import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createBehaviorsRouter } from '../src/modules/general-data/behaviors/presentation/behaviors-router.js';
import { PostgresBehaviorCatalog } from '../src/modules/general-data/behaviors/infrastructure/datasources/postgres-behaviors.js';
import { effectiveCompanyQuery } from '../src/modules/general-data/company/infrastructure/datasources/effective-company-query.js';
import { emptyCompanyOverlay } from '../src/modules/general-data/company/domain/company-settings.js';
import { newToken } from '../src/modules/general-data/users/infrastructure/web-credentials.js';
import { cookieName } from '../src/modules/general-data/users/presentation/web-session-http.js';
import { errorHandler } from '../src/shared/infrastructure/http/error-handler.js';
import type { PostgresConnectionFactory } from '../src/shared/infrastructure/database/postgres-pool.js';
import { postgresWriteBoundary } from '../src/shared/infrastructure/http/postgres-write-boundary.js';

const token = newToken();
const base = '/api/general-data/behaviors';

it('permite modificar y restablecer una opción del catálogo sin corregir la base de OMNIS', async () => {
  const db = new PGlite();
  const connect: PostgresConnectionFactory = async () => ({
    async query<T extends object>(sql: string, values?: unknown[]) {
      return values ? db.query<T>(sql, values) : { rows: (await db.exec(sql)).at(-1)?.rows as T[] ?? [] };
    },
    release() {},
  });
  try {
    const catalog = new PostgresBehaviorCatalog(connect, () => true);
    const actor = { id: 'behavior-admin', identification: 'qa', name: 'QA', group: 0, legacyId: null, administrator: true };
    const readerToken = newToken();
    const native = '0'.repeat(70) + '1';
    const app = express().use(express.json()).use('/api', postgresWriteBoundary)
      .use(base, createBehaviorsRouter({
        authenticate: async candidate => candidate === token ? actor
          : candidate === readerToken ? { ...actor, administrator: false } : null,
        session: async () => ({ capabilities: { generalData: true, behaviors: true } }),
      }, async () => native, undefined, undefined, undefined, catalog)).use(errorHandler);
    const read = async () => (await request(app).get(base + '?module=OCOM').set('Cookie', `${cookieName}=${token}`).expect(200))
      .body.data.items.find((item: { position: number }) => item.position === 71);
    const change = (revision: number, override: boolean | null, session = token, requestKey?: string) => request(app).patch(base + '/71')
      .set('Host', 'localhost:5173').set('Origin', 'http://localhost:5173').set('Cookie', `${cookieName}=${session}`)
      .send({ revision, override, requestKey });
    expect(await read()).toMatchObject({ appliesInWeb: true, setting: { revision: 0, override: null, nativeEnabled: true, canEdit: true } });
    await change(0, false, readerToken).expect(403);
    const retryKey = randomUUID();
    const first = await change(0, false, token, retryKey).expect(200);
    await change(0, true).expect(409);
    expect((await read()).setting).toMatchObject({ revision: 1, override: false, nativeEnabled: true });
    const override = (await catalog.load()).get(71)?.override ? '1' : '0';
    await db.exec("CREATE TABLE FCIA(CIASEQ integer,CIAALIAS text,CIACOMPORTA text); INSERT INTO FCIA VALUES (1,'TUVANSA','1'),(2,'OTHER','1');");
    const query = effectiveCompanyQuery('SELECT CIACOMPORTA AS flags FROM {{FCIA}} ORDER BY CIASEQ', [],
      emptyCompanyOverlay, true, native.slice(0, 70) + override);
    expect((await db.query(query.sql.replace('?', '$1'), query.values)).rows).toEqual([{ flags: '0'.repeat(71) }, { flags: '1' }]);
    await change(1, null).expect(200);
    await change(0, false, token, retryKey).expect(200, first.body);
    await change(0, true, token, retryKey).expect(409).expect(response => {
      expect(response.body.error.code).toBe('BEHAVIOR_REQUEST_REUSED');
    });
    expect((await db.query('SELECT revision FROM tuvansa.behavior_catalog_audit WHERE position=71')).rows).toHaveLength(2);
    expect((await read()).setting).toMatchObject({ revision: 2, override: null, nativeEnabled: true });
  } finally { await db.close(); }
}, 30_000);

it('permite guardar el comportamiento 109 por la ruta pública habilitada para PostgreSQL', async () => {
  const actor = { id: 'behavior-admin', identification: 'qa', name: 'Prueba', group: 0, legacyId: null, administrator: true };
  const store = {
    load: async () => ({ revision: 0, override: null }),
    save: vi.fn(async () => ({ revision: 1, override: false })),
  };
  const app = express().use(express.json()).use('/api', postgresWriteBoundary)
    .use(base, createBehaviorsRouter({
      authenticate: async candidate => candidate === token ? actor : null,
      session: async () => ({ capabilities: { generalData: true, behaviors: true } }),
    }, async () => '0'.repeat(108) + '1', undefined, store)).use(errorHandler);
  await request(app).patch(base + '/109').set('Host', 'localhost:5173').set('Origin', 'http://localhost:5173')
    .set('Cookie', `${cookieName}=${token}`).send({ revision: 0, override: false }).expect(200);
  expect(store.save).toHaveBeenCalledWith(actor.id, 0, false, undefined);
});

function fixture(flags: string | null | undefined, capabilities = { generalData: true, behaviors: true }) {
  const readFlags = vi.fn(async () => flags);
  const actor = { id: 'behavior-test', identification: 'qa', name: 'Prueba', group: 0, legacyId: null, administrator: false };
  const app = express().use(base, createBehaviorsRouter({
    authenticate: async candidate => candidate === token ? actor : null,
    session: async () => ({ capabilities }),
  }, readFlags)).use(errorHandler);
  const get = (suffix = '') => request(app).get(base + suffix).set('Cookie', `${cookieName}=${token}`);
  return { app, get, readFlags };
}

it('expone el 68 en O.C. y Todos, y guarda las tres opciones con la revisión y el actor', async () => {
  const admin = { id: 'behavior-admin', identification: 'qa', name: 'Prueba', group: 0, legacyId: null, administrator: true };
  const readerToken = newToken();
  let setting: { revision: number; override: boolean | null } = { revision: 0, override: null };
  const store = {
    load: async () => setting,
    save: vi.fn(async (_actor: string, revision: number, override: boolean | null) => {
      setting = { revision: revision + 1, override };
      return setting;
    }),
  };
  const app = express().use(express.json()).use('/api', postgresWriteBoundary)
    .use(base, createBehaviorsRouter({
      authenticate: async candidate => candidate === token ? admin
        : candidate === readerToken ? { ...admin, administrator: false } : null,
      session: async () => ({ capabilities: { generalData: true, behaviors: true } }),
    }, async () => '0'.repeat(67) + '1', undefined, undefined, store)).use(errorHandler);
  const get = (suffix: string) => request(app).get(base + suffix).set('Cookie', `${cookieName}=${token}`).expect(200);
  const patch = (session: string) => request(app).patch(base + '/68')
    .set('Host', 'localhost:5173').set('Origin', 'http://localhost:5173').set('Cookie', `${cookieName}=${session}`);
  for (const suffix of ['', '?module=OCOM']) {
    const { body } = await get(suffix);
    expect(body.data.receiveConfirmedPurchaseOrder).toEqual({ revision: 0, override: null, canEdit: true, nativeEnabled: true });
  }
  expect((await get('?module=REC')).body.data).not.toHaveProperty('receiveConfirmedPurchaseOrder');
  await patch(readerToken).send({ revision: 0, override: true }).expect(403);
  const overrides = [true, false, null];
  for (const [revision, override] of overrides.entries()) {
    const { body } = await patch(token).send({ revision, override }).expect(200);
    expect(body.data).toEqual({ revision: revision + 1, override });
  }
  expect(store.save.mock.calls).toEqual(overrides.map((override, revision) => [admin.id, revision, override, undefined]));
});

describe('Comportamientos en consulta', () => {
  it('rechaza sesiones sin los permisos y evita consultar los valores', async () => {
    const { app, get, readFlags } = fixture('1', { generalData: true, behaviors: false });
    await request(app).get(base).expect(401);
    await get().expect(403);
    expect(readFlags).not.toHaveBeenCalled();

    const noGeneralData = fixture('1', { generalData: false, behaviors: true });
    await noGeneralData.get().expect(403);
    expect(noGeneralData.readFlags).not.toHaveBeenCalled();
  });

  it('devuelve las posiciones confirmadas en orden y conserva valores sin interpretación', async () => {
    const { get } = fixture('0'.repeat(9) + '1?');
    const response = await get().expect(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const { items, pendingModules } = response.body.data;
    expect(items).toEqual(expect.arrayContaining([
      { position: 2, label: 'Facturar pedidos sólo con inventarios.', modules: ['FACT'], enabled: false },
      { position: 10, label: 'Facturar pedidos únicamente asignados.', modules: ['FACT'], enabled: true },
      expect.objectContaining({ position: 11, enabled: null }),
      expect.objectContaining({ position: 121, enabled: null }),
    ]));
    const positions = items.map((item: { position: number }) => item.position);
    expect(positions).toEqual(Array.from({ length: 121 }, (_, index) => index + 1));
    expect(pendingModules).toEqual([]);
  });

  it('valida filtros e incluye una opción compartida en sus dos módulos', async () => {
    const { get, readFlags } = fixture(null);
    await get('?module=UNKNOWN').expect(400);
    await get('?module=PED&module=FACT').expect(400);
    expect(readFlags).not.toHaveBeenCalled();
    for (const module of ['PED', 'FACT']) {
      const { body } = await get('?module=' + module).expect(200);
      const { items } = body.data;
      expect(items).toContainEqual(expect.objectContaining({ position: 5, enabled: null }));
      expect(items.every((item: { modules: string[] }) => item.modules.includes(module))).toBe(true);
    }
  });

  it('devuelve las opciones incorporadas con sus estados y filtros verificados', async () => {
    const addedOptions = [
      { position: 7, modules: [], flag: '?', enabled: null },
      { position: 12, modules: ['FACT'], flag: '1', enabled: true },
      { position: 13, modules: [], flag: '0', enabled: false },
      { position: 14, modules: [], flag: '1', enabled: true },
      { position: 15, modules: [], flag: '0', enabled: false },
      { position: 16, modules: [], flag: '1', enabled: true },
      { position: 17, modules: [], flag: '0', enabled: false },
      { position: 19, modules: ['FACT'], flag: '0', enabled: false },
      { position: 23, modules: [], flag: '0', enabled: false },
      { position: 24, modules: ['REC'], flag: '0', enabled: false },
      { position: 25, modules: [], flag: '?', enabled: null },
      { position: 26, modules: [], flag: '1', enabled: true },
      { position: 27, modules: ['PED'], flag: '1', enabled: true },
      { position: 29, modules: ['FACT'], flag: '?', enabled: null },
      { position: 30, modules: [], flag: '1', enabled: true },
      { position: 37, modules: ['CIA'], flag: '0', enabled: false },
      { position: 40, modules: ['PDC'], flag: '1', enabled: true },
      { position: 44, modules: ['PDC'], flag: '0', enabled: false },
      { position: 45, modules: ['INV', 'CON'], flag: '1', enabled: true },
      { position: 50, modules: [], flag: '0', enabled: false },
      { position: 52, modules: ['FACT'], flag: '1', enabled: true },
      { position: 53, modules: ['FACT'], flag: '0', enabled: false },
      { position: 59, modules: ['REC'], flag: '1', enabled: true },
      { position: 60, modules: ['PDC'], flag: '?', enabled: null },
      { position: 61, modules: ['FACT'], flag: '1', enabled: true },
      { position: 62, modules: ['PED'], flag: '0', enabled: false },
      { position: 64, modules: ['CIA'], flag: '1', enabled: true },
      { position: 65, modules: ['REC'], flag: '0', enabled: false },
      { position: 66, modules: [], flag: '0', enabled: false },
      { position: 70, modules: ['POS'], flag: '0', enabled: false },
      { position: 71, modules: ['OCOM'], flag: '1', enabled: true },
      { position: 72, modules: ['PED'], flag: '?', enabled: null },
      { position: 74, modules: ['INV'], flag: '0', enabled: false },
      { position: 75, modules: ['CIA', 'CON'], flag: '1', enabled: true },
      { position: 76, modules: ['CIA'], flag: '0', enabled: false },
      { position: 77, modules: ['POS'], flag: '1', enabled: true },
      { position: 78, modules: ['CON', 'REC'], flag: '1', enabled: true },
      { position: 79, modules: ['INV'], flag: '?', enabled: null },
      { position: 80, modules: ['POS'], flag: '?', enabled: null },
      { position: 81, modules: [], flag: '1', enabled: true },
      { position: 82, modules: [], flag: '0', enabled: false },
      { position: 84, modules: ['CON'], flag: '0', enabled: false },
      { position: 85, modules: ['PDC'], flag: '1', enabled: true },
      { position: 88, modules: ['POS'], flag: '0', enabled: false },
      { position: 89, modules: ['POS'], flag: '1', enabled: true },
      { position: 90, modules: ['PDC'], flag: '0', enabled: false },
      { position: 104, modules: ['POS'], flag: '1', enabled: true },
      { position: 112, modules: ['POS'], flag: '0', enabled: false },
      { position: 116, modules: [], flag: '0', enabled: false },
      { position: 117, modules: [], flag: '1', enabled: true },
      { position: 119, modules: [], flag: '0', enabled: false },
      { position: 120, modules: [], flag: '1', enabled: true },
    ];
    const flags = Array<string>(121).fill('?');
    for (const { position, flag } of addedOptions) flags[position - 1] = flag;
    const { get } = fixture(flags.join(''));
    const positions = new Set(addedOptions.map(({ position }) => position));

    for (const module of [undefined, 'CLI', 'INV', 'PED', 'FACT', 'POS', 'PRV', 'OCOM', 'REC', 'PDC', 'CON', 'CIA']) {
      const { body } = await get(module ? '?module=' + module : '').expect(200);
      const expected = addedOptions
        .filter(({ modules }) => module === undefined || modules.includes(module))
        .map(({ position, modules, enabled }) => expect.objectContaining({ position, modules, enabled }));
      expect(body.data.items.filter(({ position }: { position: number }) => positions.has(position))).toEqual(expected);
    }
  });

  it('distingue una empresa ausente y ofrece solamente consulta', async () => {
    const { app, get, readFlags } = fixture(undefined);
    await request(app).patch(base).set('Cookie', `${cookieName}=${token}`).expect(404);
    expect(readFlags).not.toHaveBeenCalled();
    await get().expect(404).expect(({ body }) => expect(body.error.code).toBe('COMPANY_NOT_FOUND'));
  });
});
