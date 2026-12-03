import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import type { Pool } from 'mysql2/promise';
import { ClientFiscalUseCases } from '../src/modules/accounts-receivable/clients/application/use-cases/client-fiscal.js';
import { ClientFiscalController, createClientFiscalRouter } from '../src/modules/accounts-receivable/clients/presentation/http/client-fiscal-controller.js';
import { effectiveUserSettings } from '../src/modules/general-data/users/domain/user-directory.js';
import { createBusinessAccess } from '../src/modules/general-data/users/presentation/business-access.js';
import { cookieName } from '../src/modules/general-data/users/presentation/web-session-http.js';
import { postgresWriteBoundary } from '../src/shared/infrastructure/http/postgres-write-boundary.js';
import { errorHandler } from '../src/shared/infrastructure/http/error-handler.js';
import { UnconfiguredClientFiscalVerificationProvider } from '../src/modules/accounts-receivable/clients/infrastructure/services/unconfigured-client-fiscal-verification-provider.js';
import type { ClientFiscalVerificationProvider } from '../src/modules/accounts-receivable/clients/domain/services/client-fiscal-verification-provider.js';
import { LegacyMysqlClientFiscalDataSource, parseCapitalRegimes } from '../src/modules/accounts-receivable/clients/infrastructure/datasources/legacy-mysql-client-fiscal-data-source.js';

vi.mock('../src/shared/infrastructure/database/legacy-mysql-pool.js', () => ({ legacyMysqlPool: {} }));

function fixture(provider: ClientFiscalVerificationProvider = new UnconfiguredClientFiscalVerificationProvider()) {
  const row = { CLISEQ: 42, CLICOD: 'TEST', CLIRFC: 'AAA010101AAA', CLINOM: 'CLIENTE PRUEBA', CLICP: '01000', CLIREGIMEN: '601', CLICFDI4CS: 123 };
  const execute = vi.fn(async (sql: string, values?: unknown[]) => {
    if (sql.startsWith('UPDATE')) {
      Object.assign(row, { CLIRFC: values![0], CLINOM: values![1], CLICP: values![2], CLIREGIMEN: values![3], CLICFDI4CS: 0 });
      return [{ affectedRows: 1 }, []];
    }
    return [sql.includes('FROM fyg') ? [{ payload: Buffer.from('SA|~|~Sociedad||') }] : [{ ...row }], []];
  });
  const db = { execute, beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn() };
  const pool = { execute, getConnection: async () => db } as unknown as Pool;
  const source = new LegacyMysqlClientFiscalDataSource(pool);
  const app = express();
  app.use(express.json());
  const useCases = new ClientFiscalUseCases(source, provider, id => source.find(id));
  const router = createClientFiscalRouter(new ClientFiscalController(useCases));
  app.use('/clients/:clientId/actions/fiscal-verification', router);
  app.use(errorHandler);
  return { app, router, source, db, row };
}

describe('Client fiscal editing', () => {
  it('loads without writes and rejects verification without inventing a checksum', async () => {
    const { app, db } = fixture();
    const base = '/clients/42/actions/fiscal-verification';
    const loaded = await request(app).get(base).expect(200);
    expect(loaded.body.data.verificationAvailable).toBe(false);
    await request(app).get(`${base}/verify`).expect(200);
    expect(db.execute.mock.calls.every(([sql]) => sql.startsWith('SELECT'))).toBe(true);
  });
  it('saves parameterized fields, invalidates the marker, and commits', async () => {
    const { source, db } = fixture();
    const original = (await source.find(42))!;
    const values = { ...original.values, name: "PRUEBA ' ?" };
    const result = await source.save(42, { values, expectedVersion: original.version });
    expect(result.status).toBe('saved');
    if (result.status === 'saved') {
      expect(result.data.verification).toBe('pending');
      expect(result.data.version).not.toBe(original.version);
    }
    const update = db.execute.mock.calls.find(([sql]) => sql.startsWith('UPDATE'))!;
    expect(update[0]).not.toContain(values.name);
    expect(update[1]).toEqual([values.taxId, values.name, values.postalCode, values.fiscalRegime, 42]);
    expect(db.commit).toHaveBeenCalledOnce();
    expect(db.release).toHaveBeenCalledOnce();
  });
  it('preserves an unchanged marker and rejects stale forms', async () => {
    const { source, db, row } = fixture();
    const original = (await source.find(42))!;
    await source.save(42, { values: original.values, expectedVersion: original.version });
    expect(row.CLICFDI4CS).toBe(123);
    expect(db.execute.mock.calls.some(([sql]) => sql.startsWith('UPDATE'))).toBe(false);
    row.CLINOM = 'CONCURRENT CHANGE';
    expect(await source.save(42, { values: original.values, expectedVersion: original.version })).toEqual({ status: 'conflict' });
    expect(db.rollback).toHaveBeenCalledOnce();
  });
  it('rolls back and releases the connection on a database error', async () => {
    const { source, db } = fixture();
    const original = (await source.find(42))!;
    db.execute.mockRejectedValueOnce(new Error('offline'));
    await expect(source.save(42, { values: original.values, expectedVersion: original.version })).rejects.toThrow('offline');
    expect(db.rollback).toHaveBeenCalledOnce();
    expect(db.release).toHaveBeenCalledOnce();
    expect(db.commit).not.toHaveBeenCalled();
  });
  it('rejects checksum overposting and stale HTTP saves', async () => {
    const { app, source, row } = fixture();
    const original = (await source.find(42))!;
    const body = { values: original.values, expectedVersion: original.version };
    const path = '/clients/42/actions/fiscal-verification';
    await request(app).patch(path).send({ ...body, CLICFDI4CS: 999 }).expect(400);
    row.CLINOM = 'CHANGED';
    await request(app).patch(path).send(body).expect(409);
    await request(app).get('/clients/invalid/actions/fiscal-verification').expect(400);
  });
  it('retains the no-society row and ignores malformed/duplicate catalog rows', () => {
    expect(parseCapitalRegimes('|~|~SIN SOCIEDAD||SA|~|~Sociedad||SA|~|~Duplicado||bad')).toEqual([
      { code: '', description: 'SIN SOCIEDAD' }, { code: 'SA', description: 'Sociedad' },
    ]);
  });
});

describe('Consulta fiscal previa', () => {
  const path = '/clients/42/actions/fiscal-verification/verify';
  const fields = { taxId: true, name: true, postalCode: true, fiscalRegime: true };
  const checked = { status: 'checked' as const, fields };

  it('carga la ficha efectiva sin llamar al proveedor y valida los datos de la ficha', async () => {
    const verify = vi.fn<ClientFiscalVerificationProvider['verify']>().mockResolvedValue(checked);
    const { app, db, row } = fixture({ mode: 'factura-digital-sandbox', verify });
    const preview = await request(app).get(path).expect(200);
    const { values, version, issues, verificationAvailable } = preview.body.data;
    expect(verificationAvailable).toBe(true);
    expect(issues).toEqual({});
    expect(verify).not.toHaveBeenCalled();
    expect(values.postalCode).toBe('01000');
    const result = await request(app).post(path).send({ expectedVersion: version }).expect(200);
    expect(verify).toHaveBeenCalledExactlyOnceWith(values);
    expect(result.body.data).toEqual({ version, fields });
    expect(db.execute.mock.calls.every(([sql]) => sql.startsWith('SELECT'))).toBe(true);
    expect(row.CLICFDI4CS).toBe(123);
  });

  it('indica indisponibilidad cuando el sandbox está deshabilitado', async () => {
    const { app } = fixture();
    const preview = await request(app).get(path).expect(200);
    expect(preview.body.data.verificationAvailable).toBe(false);
    const result = await request(app).post(path).send({ expectedVersion: preview.body.data.version }).expect(501);
    expect(result.body.error.code).toBe('FISCAL_VERIFICATION_UNAVAILABLE');
  });

  it('rechaza valores aportados por el navegador y datos incompletos antes de consultar', async () => {
    const verify = vi.fn<ClientFiscalVerificationProvider['verify']>();
    const { app, row } = fixture({ mode: 'factura-digital-sandbox', verify });
    row.CLICP = '1000';
    const preview = await request(app).get(path).expect(200);
    expect(preview.body.data.issues).toEqual({ postalCode: expect.any(String) });
    const body = { expectedVersion: preview.body.data.version };
    await request(app).post(path).send({ ...body, values: { postalCode: '99999' } }).expect(400);
    const blocked = await request(app).post(path).send(body).expect(422);
    expect(blocked.body.error.code).toBe('FISCAL_DATA_INVALID');
    expect(verify).not.toHaveBeenCalled();
  });

  it('permite consultar el RFC cuando el proveedor sólo coteja ese campo', async () => {
    const verify = vi.fn<ClientFiscalVerificationProvider['verify']>().mockResolvedValue({
      status: 'checked', fields: { taxId: true, name: null, postalCode: null, fiscalRegime: null },
    });
    const { app, row } = fixture({ mode: 'facturandola-sandbox', verify });
    row.CLICP = '';
    const { body: { data } } = await request(app).get(path).expect(200);
    expect(data).toMatchObject({ sandbox: 'facturandola', verificationMode: 'facturandola-sandbox', issues: {} });
    await request(app).post(path).send({ expectedVersion: data.version }).expect(200);
    expect(verify).toHaveBeenCalledOnce();
  });

  it('detecta datos obsoletos antes de consultar al proveedor', async () => {
    const verify = vi.fn<ClientFiscalVerificationProvider['verify']>();
    const { app, row } = fixture({ mode: 'factura-digital-sandbox', verify });
    const preview = await request(app).get(path).expect(200);
    row.CLINOM = 'EDITADO';
    await request(app).post(path).send({ expectedVersion: preview.body.data.version }).expect(409);
    expect(verify).not.toHaveBeenCalled();
  });

  it('descarta el resultado si el cliente cambió mientras respondía el proveedor', async () => {
    const verify = vi.fn<ClientFiscalVerificationProvider['verify']>();
    const { app, row } = fixture({ mode: 'factura-digital-sandbox', verify });
    const preview = await request(app).get(path).expect(200);
    verify.mockImplementation(async () => { row.CLINOM = 'EDITADO DURANTE CONSULTA'; return checked; });
    const response = await request(app).post(path).send({ expectedVersion: preview.body.data.version }).expect(409);
    expect(response.body.error.code).toBe('FISCAL_DATA_CHANGED');
    expect(row.CLICFDI4CS).toBe(123);
  });

  it('sanea errores de red y respuestas mal formadas', async () => {
    const verify = vi.fn<ClientFiscalVerificationProvider['verify']>()
      .mockRejectedValueOnce(new Error('private transport detail'))
      .mockResolvedValueOnce({ status: 'invalid-response' })
      .mockResolvedValueOnce({ status: 'unavailable', reason: 'no-credits' });
    const { app } = fixture({ mode: 'factura-digital-sandbox', verify });
    const { body } = await request(app).get(path).expect(200);
    const input = { expectedVersion: body.data.version };
    const result = await request(app).post(path).send(input).expect(503);
    expect(JSON.stringify(result.body)).not.toContain('private transport detail');
    await request(app).post(path).send(input).expect(502);
    const exhausted = await request(app).post(path).send(input).expect(503);
    expect(exhausted.body.error.code).toBe('FISCAL_PROVIDER_NO_CREDITS');
  });

  it('mantiene la sesión, el origen y el alcance de clientes en las dos rutas', async () => {
    const verify = vi.fn<ClientFiscalVerificationProvider['verify']>().mockResolvedValue(checked);
    const { router } = fixture({ mode: 'factura-digital-sandbox', verify });
    const token = 'a'.repeat(43);
    const cookie = `${cookieName}=${token}`;
    const app = express().use(express.json()).use('/api', postgresWriteBoundary,
      createBusinessAccess(async value => value === token ? {
        id: 'g-1', identification: 'QA', name: 'Prueba', legacyId: 1, group: 1, administrator: false,
        access: { ...effectiveUserSettings(), ownCustomersOnly: true },
      } : null, async () => new Set([42])));
    app.use('/api/accounts-receivable/clients/:clientId/actions/fiscal-verification', router);
    app.use(errorHandler);
    const allowed = '/api/accounts-receivable' + path;
    const forbidden = allowed.replace('/42/', '/43/');
    const post = (route: string, origin = 'http://localhost:5173') => request(app).post(route)
      .set('Host', 'localhost:5173').set('Origin', origin).set('Cookie', cookie);
    await request(app).get(allowed).expect(401);
    await request(app).get(forbidden).set('Cookie', cookie).expect(404);
    const preview = await request(app).get(allowed).set('Cookie', cookie).expect(200);
    const body = { expectedVersion: preview.body.data.version };
    await post(forbidden).send(body).expect(404);
    await post(allowed, 'https://otro.example').send(body).expect(403);
    expect(verify).not.toHaveBeenCalled();
    await post(allowed).send(body).expect(200);
    expect(verify).toHaveBeenCalledTimes(1);
  });
});
