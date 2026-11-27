import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MovementCatalog } from '../src/modules/general-data/movement-types/application/movement-catalog.js';
import { documentSeries } from '../src/modules/general-data/movement-types/domain/document-series.js';
import {
  companyPermission, movementCatalogPermission, movementDefaults, movementPermissions,
  type MovementType, type NativeGeneralData,
} from '../src/modules/general-data/movement-types/domain/movement-type.js';
import { reserveWebDocumentNumber } from '../src/modules/general-data/movement-types/infrastructure/datasources/postgres-document-series.js';
import { PostgresMovementTypes } from '../src/modules/general-data/movement-types/infrastructure/datasources/postgres-movement-types.js';
import { createMovementCatalogRouter } from '../src/modules/general-data/movement-types/presentation/movement-catalog-router.js';
import { generalDataPermission, userCatalogPermission, type LegacyUserDirectory } from '../src/modules/general-data/users/domain/user-directory.js';
import { PostgresWebAccess } from '../src/modules/general-data/users/infrastructure/postgres-web-access.js';
import { createUserDirectoryRouter, createWebSessionRouter } from '../src/modules/general-data/users/presentation/web-access-router.js';
import type { PostgresConnectionFactory } from '../src/shared/infrastructure/database/postgres-pool.js';
import { errorHandler } from '../src/shared/infrastructure/http/error-handler.js';
import { postgresWriteBoundary } from '../src/shared/infrastructure/http/postgres-write-boundary.js';

const db = new PGlite();
let available = Promise.resolve();
let failReceipt = false;
let failCatalog = false;
const connect: PostgresConnectionFactory = async () => {
  const current = available;
  let release!: () => void;
  available = new Promise<void>(resolve => { release = resolve; });
  await current;
  return { release, async query<T extends object>(sql: string, parameters?: unknown[]) {
    if (failCatalog && sql.includes('FROM tuvansa.movement_types')) throw new Error('connection interrupted');
    if (failReceipt && sql.startsWith('INSERT INTO tuvansa.movement_type_requests')) throw new Error('receipt interrupted');
    return parameters ? db.query<T>(sql, parameters) : { rows: (await db.exec(sql)).at(-1)?.rows as T[] ?? [] };
  } };
};

it('continúa el consecutivo guardado aunque cambie el ancho del folio', async () => {
  const client = await connect();
  try {
    await client.query('BEGIN');
    await client.query('CREATE SCHEMA IF NOT EXISTS tuvansa');
    await client.query('CREATE TABLE tuvansa.purchase_orders (number text PRIMARY KEY)');
    await client.query("INSERT INTO tuvansa.purchase_orders VALUES ('OFW0031'), ('OBW09999'), ('OFW00030')");
    const series = documentSeries('OF', 7, 29);
    await expect(reserveWebDocumentNumber(client, 'purchase_orders', series)).resolves.toBe('OFW00032');
  } finally {
    try { await client.query('ROLLBACK'); } finally { client.release(); }
  }
});

const keys = [generalDataPermission, userCatalogPermission, companyPermission, movementCatalogPermission, ...Object.values(movementPermissions)];
const denied = new Set<string>();
const admin = { legacyId: 100, identification: 'configuracion', name: 'Administración de prueba', group: 0, active: true, shared: false };
const nativeUsers: LegacyUserDirectory = {
  users: async () => [admin],
  user: async id => id === 100 ? admin : undefined,
  permissions: async (_group, filter) => keys.filter(key => !filter || filter.includes(key)).map(key =>
    ({ key, label: key, module: 'General', allowed: !denied.has(key), requiresSupervisor: false })),
};
const access = new PostgresWebAccess(nativeUsers, connect);
const type = (id: number, company: number, module: number, code: string, description: string): MovementType => ({
  id, company, module, code, lastFolio: 876, revision: 0, updatedAt: null, updatedBy: null,
  settings: { ...movementDefaults, description, convertTo: 'FE', number: 123 },
});
const rows = [
  type(10, 0, 4, 'AB', 'Facturación compartida'),
  type(20, 1, 4, 'FA', 'Remisión de facturación'),
  type(30, 1, 4, 'FZ', 'Otra facturación'),
  type(40, 1, 2, 'FA', 'Entrada de inventarios'),
];
const native: NativeGeneralData = {
  company: async () => ({
    name: 'Empresa de prueba', alias: 'MEX', warehouse: '01', currency: 'PESOS', vatRate: 16,
    createdAt: null, lastClosedAt: null, captureFrom: '2025-01-01', captureUntil: '2025-10-31',
    fiscalFrom: '2025-01-01', fiscalUntil: '2025-12-31', invoiceType: 'FA', creditNoteType: 'CA',
  }),
  types: async () => rows,
};
const app = express().use(express.json()).use('/api', postgresWriteBoundary)
  .use('/api/session', createWebSessionRouter(access))
  .use('/api/general-data', createUserDirectoryRouter(access))
  .use('/api/general-data', createMovementCatalogRouter(access, new MovementCatalog(native, new PostgresMovementTypes(connect, true))))
  .use(errorHandler);
const root = '/api/general-data/movement-types';
const companyPath = '/api/general-data/company';
const password = 'Movimiento-qa';
const origin = 'http://localhost:5173';
let cookie = '';
const read = (path: string) => request(app).get(path).set('Cookie', cookie);
const change = (verb: 'post' | 'patch', path: string) => request(app)[verb](path)
  .set('Host', 'localhost:5173').set('Origin', origin).set('Cookie', cookie);

beforeAll(async () => {
  const { token } = await access.bootstrapAdministrator(100, 'configuracion-web');
  await change('post', '/api/session/activation').send({ token, password }).expect(204);
  const login = await change('post', '/api/session').send({ identification: 'configuracion-web', password }).expect(200);
  cookie = (login.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
}, 30_000);
afterAll(async () => { await db.close(); });

describe('Datos Generales', () => {
  it('protege la entrada, el enlace de empresa y cada acción del catálogo', async () => {
    await request(app).get(companyPath).expect(401);
    await request(app).get(`${root}/20`).expect(401);
    denied.add(generalDataPermission);
    await read(companyPath).expect(403);
    await read(`${root}/20`).expect(403);
    denied.delete(generalDataPermission);
    denied.add(companyPermission);
    await read(`${companyPath}?contextual=true`).expect(403);
    const { body } = await read(companyPath).expect(200);
    expect(body.data).toMatchObject({ lastClosedAt: null, captureUntil: '2025-10-31', fiscalUntil: '2025-12-31' });
    denied.delete(companyPermission);
    denied.add(movementCatalogPermission);
    await read(`${root}/20`).expect(403);
    denied.delete(movementCatalogPermission);
    denied.add(movementPermissions.search);
    await read(root).expect(403);
    await read(`${root}/20?search=FA`).expect(403);
    await read(`${root}/first`).expect(200);
    denied.delete(movementPermissions.search);
    denied.add(movementPermissions.next);
    await read(`${root}/20/next`).expect(403);
    await read(`${root}/20/previous`).expect(200);
    denied.delete(movementPermissions.next);
    denied.add(movementPermissions.previous);
    await read(`${root}/20/previous`).expect(403);
    denied.delete(movementPermissions.previous);
    denied.add(movementPermissions.create);
    await change('post', root).send({}).expect(403);
    await change('post', `${root}/10/actions/duplicate`).send({}).expect(403);
    denied.delete(movementPermissions.create);
    denied.add(movementPermissions.edit);
    await change('patch', `${root}/20`).send({}).expect(403);
    denied.delete(movementPermissions.edit);
    await change('post', root).set('Origin', 'https://fuera.example').send({}).expect(403);
  });

  it('busca por descripción o clave, pagina y conserva el alcance al recorrer', async () => {
    const filters = { search: 'facturacion', module: 4 };
    const page = await read(root).query({ ...filters, offset: 1, limit: 1 }).expect(200);
    expect(page.body.data).toMatchObject({ items: [{ id: 20 }], total: 3 });
    const byCode = await read(root).query({ search: 'fa', company: 1, module: 2 }).expect(200);
    expect(byCode.body.data).toMatchObject({ items: [{ id: 40 }], total: 1 });
    const prev = await read(`${root}/20/previous`).query(filters).expect(200);
    expect(prev.body.data).toMatchObject({ id: 10, company: 0, hasPrevious: false, hasNext: true });
    const next = await read(`${root}/20/next`).query(filters).expect(200);
    expect(next.body.data).toMatchObject({ id: 30, hasPrevious: true, hasNext: false });
    expect((await read(`${root}/30/next`).query(filters).expect(200)).body.data).toBeNull();
    expect((await read(`${root}/10/previous`).query(filters).expect(200)).body.data).toBeNull();
    await read(`${root}/999`).expect(404);
  });

  it('duplica a México con identidad nueva y valida claves por compañía y módulo', async () => {
    const body = { requestKey: randomUUID(), revision: 0, code: ' ab ', settings: { title1: 'Entrega' } };
    const url = `${root}/10/actions/duplicate`;
    await change('patch', `${root}/10`).send({ requestKey: randomUUID(), revision: 0, settings: { number: 4 } }).expect(403);
    const first = await change('post', url).send(body).expect(201);
    expect(first.body.data).toMatchObject({ company: 1, module: 4, code: 'AB', revision: 1, lastFolio: 0,
      settings: { number: 123, convertTo: 'FE', title1: 'Entrega' } });
    expect((await change('post', url).send(body).expect(201)).body).toEqual(first.body);
    await change('post', url).send({ ...body, code: 'FZ' }).expect(409);
    await change('post', root).send({ requestKey: randomUUID(), module: 4, code: ' Fa ', settings: { description: 'Repite' } }).expect(409);
    await change('post', root).send({ requestKey: randomUUID(), module: 0, code: 'FA', settings: { description: 'Otro módulo' } }).expect(201);
  });

  it('detecta ediciones concurrentes, conserva la identidad y devuelve el recibo original', async () => {
    const url = `${root}/20`;
    const first = { requestKey: randomUUID(), revision: 0, settings: { convertTo: 'XX' } };
    const second = { requestKey: randomUUID(), revision: 0, settings: { vat: 14 } };
    const replies = await Promise.all([change('patch', url).send(first), change('patch', url).send(second)]);
    expect(replies.map(result => result.status).sort()).toEqual([200, 409]);
    const index = replies.findIndex(result => result.status === 200);
    const accepted = index === 0 ? first : second;
    await change('patch', url).send({ ...first, code: 'XX' }).expect(400);
    await change('patch', url).send({ requestKey: randomUUID(), revision: 1, settings: { title1: 'Actual' } }).expect(200);
    const receipt = await change('patch', url).send(accepted).expect(200);
    expect(receipt.body).toEqual(replies[index]!.body);
    expect((await read(url).expect(200)).body.data).toMatchObject({ id: 20, code: 'FA', company: 1, module: 4, revision: 2,
      lastFolio: 876, updatedBy: 'g-100', settings: { ...accepted.settings, number: 123, title1: 'Actual' } });
    expect((await db.query('SELECT revision,actor FROM tuvansa.movement_type_changes WHERE type_id=20 ORDER BY revision')).rows)
      .toEqual([{ revision: 1, actor: 'g-100' }, { revision: 2, actor: 'g-100' }]);
  });

  it('devuelve un error recuperable y revierte las escrituras parciales', async () => {
    const body = { requestKey: randomUUID(), module: 3, code: 'Q1', settings: { description: 'Recuperable' } };
    failReceipt = true;
    try {
      const result = await change('post', root).send(body).expect(503);
      expect(result.body.error.code).toBe('MOVEMENT_TYPES_UNAVAILABLE');
    } finally { failReceipt = false; }
    expect((await read(root).query({ search: 'Q1' }).expect(200)).body.data.total).toBe(0);
    const result = await change('post', root).send(body).expect(201);
    expect(result.body.data.revision).toBe(1);
    failCatalog = true;
    try { await read(root).expect(503); } finally { failCatalog = false; }
    expect((await read(`${root}/${result.body.data.id}`).expect(200)).body.data.code).toBe('Q1');
  });
});
