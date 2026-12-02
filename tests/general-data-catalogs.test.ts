import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import express from 'express';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { Catalogs } from '../src/modules/general-data/catalogs/application/catalogs.js';
import { catalogCapabilities, type CatalogFields, type CatalogKind, type CatalogRecord, type NativeCatalogs } from '../src/modules/general-data/catalogs/domain/catalog.js';
import { PostgresCatalogs } from '../src/modules/general-data/catalogs/infrastructure/datasources/postgres-catalogs.js';
import { createCatalogRouter } from '../src/modules/general-data/catalogs/presentation/catalog-router.js';
import { effectiveUserSettings } from '../src/modules/general-data/users/domain/user-directory.js';
import { newToken } from '../src/modules/general-data/users/infrastructure/web-credentials.js';
import { cookieName } from '../src/modules/general-data/users/presentation/web-session-http.js';
import { env } from '../src/config/env.js';
import type { PostgresConnectionFactory } from '../src/shared/infrastructure/database/postgres-pool.js';
import { errorHandler } from '../src/shared/infrastructure/http/error-handler.js';
import { postgresWriteBoundary } from '../src/shared/infrastructure/http/postgres-write-boundary.js';

const pg = new PGlite();
let available = Promise.resolve();
const connect: PostgresConnectionFactory = async () => {
  const ready = available;
  let release!: () => void;
  available = new Promise<void>(resolve => { release = resolve; });
  await ready;
  return { release, async query<T extends object>(sql: string, params?: unknown[]) {
    return params ? pg.query<T>(sql, params) : { rows: (await pg.exec(sql)).at(-1)?.rows as T[] ?? [] };
  } };
};

const makeRecord = (id: number, code: string, group: string, company: number, fields: CatalogFields): CatalogRecord =>
  ({ id, code, group, company, fields, deleted: false, revision: 0, updatedAt: null, updatedBy: null });
const rows: Partial<Record<CatalogKind, CatalogRecord[]>> = {
  units: [makeRecord(11, 'M', '', 0, { UDESCR: 'Métro', UEQUIV: 1, UTIPO: 3 }),
    makeRecord(12, 'PZ', '', 0, { UDESCR: 'Pieza', UEQUIV: 1, UTIPO: 0 })],
  parameters: [makeRecord(21, '01', '2', 0, { AGDESCR: 'Clasificador', AGTIPO: 1 })],
  families: [makeRecord(31, '01', '1', 0, { FAMDESCR: 'Familia padre', FAMPADRE: '' }),
    makeRecord(32, '02', '1', 0, { FAMDESCR: 'Familia hija', FAMPADRE: '01' })],
  warehouses: [makeRecord(41, '01', '', 1, { CATDESCR: 'México' }), makeRecord(42, '02', '', 2, { CATDESCR: 'Otra sucursal' })],
  'cost-centers': [makeRecord(51, '9', '', 0, { CATDESCR: 'Administración' }),
    makeRecord(52, '8', '', 2, { CATDESCR: 'Otra multicía' })],
};
let warehousesEnabled = true;
const native: NativeCatalogs = {
  scope: async (kind, company) => ({
    company, warehousesEnabled: kind !== 'warehouses' || warehousesEnabled,
    defaultGroup: kind === 'families' || kind === 'parameters' ? '1' : '',
    groups: kind === 'families' || kind === 'parameters' ? [{ code: '1', label: 'Uno' }, { code: '2', label: 'Dos' }] : [],
  }),
  records: async kind => rows[kind] ?? [],
  unitInUse: async code => code === 'PZ',
};
const denied = new Set<string>();
const session = newToken();
const actor = { id: 'catalog-test', name: 'Pruebas', identification: 'test', group: 0, administrator: true, legacyId: null,
  access: { ...effectiveUserSettings(), company: 1 } };
const access = {
  authenticate: async (token?: string) => token === session ? actor : null,
  session: async () => ({ capabilities: { catalogs: catalogCapabilities(true, key => !denied.has(key)) } }),
};
const store = new PostgresCatalogs(connect, true);
const app = express().use(express.json())
  .use('/api', postgresWriteBoundary)
  .use('/api/general-data/catalogs', createCatalogRouter(access, new Catalogs(native, store))).use(errorHandler);
const base = '/api/general-data/catalogs';
const origin = env.WEB_SESSION_ORIGIN || 'http://localhost';
const authorized = (method: 'get' | 'post' | 'patch', path: string) =>
  request(app)[method](base + path).set('Cookie', `${cookieName}=${session}`).set('Host', 'localhost').set('Origin', origin);

afterAll(() => pg.close());

describe('mantenimiento de Datos Generales', () => {
  it('verifica la entrada, cada acción, los grupos y el alcance de multicía', async () => {
    await request(app).get(base + '/units/first').expect(401);
    denied.add('MCATALOGOS2');
    await authorized('get', '/units/first').expect(403);
    denied.clear();
    denied.add('ECIA#6/21');
    await authorized('get', '/units/first').expect(200);
    await authorized('get', '/units?search=metro').expect(403);
    await authorized('get', '/units/11?search=metro').expect(403);
    denied.clear();
    denied.add('ECIA#6/7');
    await authorized('patch', '/units/11').send({ requestKey: randomUUID(), revision: 0, fields: { UDESCR: 'Cambio' } }).expect(403);
    denied.clear();
    denied.add('ECIA#2/21');
    await authorized('get', '/parameters/21').expect(403);
    denied.clear();
    await authorized('get', '/parameters/21').expect(200);
    await authorized('get', '/warehouses/42').expect(404);
    await authorized('get', '/warehouses/first?companyId=2').expect(403);
    warehousesEnabled = false;
    await authorized('get', '/warehouses/schema').expect(409);
    warehousesEnabled = true;
    await authorized('post', '/warehouses/41/actions/remove').send({ requestKey: randomUUID(), revision: 0 }).expect(403);
  });

  it('busca sin acentos y mantiene límites con los mismos filtros', async () => {
    const response = await authorized('get', '/units?search=metro').expect(200);
    expect(response.body.data.items.map((item: CatalogRecord) => item.code)).toEqual(['M']);
    const first = await authorized('get', '/units/first?search=metro').expect(200);
    expect(first.body.data).toMatchObject({ id: 11, hasNext: false, hasPrevious: false });
    await authorized('get', '/units/11/next?search=metro').expect(200, { data: null });
    await authorized('get', '/units/11/previous').expect(200, { data: null });
  });

  it('mantiene catálogos FALMCAT por tipo, permiso, multicía y clave', async () => {
    denied.add('MCAT4');
    await authorized('get', '/cost-centers/schema').expect(403);
    denied.clear();
    await authorized('get', '/cost-centers/52').expect(404);
    const create = (url: string, code: string) => authorized('post', url).send({
      requestKey: randomUUID(), code, fields: { CATDESCR: 'Registro de prueba' },
    });
    await create('/cost-centers', '0').expect(400);
    await create('/cost-centers', '9').expect(409);
    const added = await create('/cost-centers', '10').expect(201);
    const tariff = await create('/tariffs', '10').expect(201);
    expect(added.body.data.fields).toMatchObject({ CATTIPO: 'CEN', CATKEY: 'CEN10', CATCOD: '10', CATCIA: 0 });
    expect(tariff.body.data.fields).toMatchObject({ CATTIPO: 'ARA', CATKEY: 'ARA10' });
    const path = '/cost-centers/' + added.body.data.id;
    const edit = { requestKey: randomUUID(), revision: 1, fields: { CATPRORRA1: 25 } };
    const updated = await authorized('patch', path).send(edit).expect(200);
    await authorized('patch', path).send(edit).expect(200, updated.body);
    await authorized('patch', path).send({ ...edit, requestKey: randomUUID() }).expect(409);
    await authorized('get', path).expect(200).expect(response => {
      expect(response.body.data).toMatchObject({ id: added.body.data.id, code: '10', revision: 2, fields: edit.fields });
    });
    await authorized('post', path + '/actions/remove').send({ requestKey: randomUUID(), revision: 2 }).expect(403);
  });

  it('serializa revisiones y devuelve el recibo original en un reintento', async () => {
    const payload = { requestKey: randomUUID(), revision: 0, fields: { UDESCR: 'Metro editado', UEQUIV: 2.5 } };
    const results = await Promise.all([
      authorized('patch', '/units/11').send(payload),
      authorized('patch', '/units/11').send({ ...payload, requestKey: randomUUID() }),
    ]);
    expect(results.map(result => result.status).sort()).toEqual([200, 409]);
    const index = results.findIndex(result => result.status === 200);
    const key = index === 0 ? payload.requestKey : (await pg.query<{ request_key: string }>(
      "SELECT request_key FROM tuvansa.catalog_record_requests WHERE receipt->>'id'='11'")).rows[0]!.request_key;
    const saved = await authorized('get', '/units/11').expect(200);
    expect(saved.body.data).toMatchObject({ revision: 1, fields: { UDESCR: 'Metro editado', UEQUIV: 2.5 } });
    const replay = await authorized('patch', '/units/11').send({ ...payload, requestKey: key,
      fields: { UEQUIV: 2.5, UDESCR: 'Metro editado' } }).expect(200);
    expect(replay.body).toEqual(results[index]!.body);
    await authorized('patch', '/units/11').send({ ...payload, requestKey: key, fields: { UDESCR: 'Otro' } }).expect(409);
    expect((await pg.query("SELECT 1 FROM tuvansa.catalog_record_changes WHERE kind='units' AND id=11")).rows).toHaveLength(1);
  });

  it('protege claves históricas, relaciones de familia y unidades en uso', async () => {
    const source = await authorized('get', '/units/11').expect(200);
    const created = await authorized('post', '/units/11/actions/duplicate').send({
      requestKey: randomUUID(), revision: source.body.data.revision, code: 'QAX', fields: { UDESCR: 'Ficticia' },
    }).expect(201);
    const { id, revision } = created.body.data;
    const payload = { requestKey: randomUUID(), revision };
    const removed = await authorized('post', `/units/${id}/actions/remove`).send(payload).expect(200);
    await authorized('post', `/units/${id}/actions/remove`).send(payload).expect(200, removed.body);
    await authorized('get', `/units/${id}`).expect(404);
    await authorized('post', '/units').send({ requestKey: randomUUID(), code: 'QAX', fields: { UDESCR: 'Otro' } }).expect(409);
    await authorized('post', '/units/12/actions/remove').send({ requestKey: randomUUID(), revision: 0 }).expect(409);
    await authorized('post', '/families/31/actions/remove').send({ requestKey: randomUUID(), revision: 0 }).expect(409);
    await authorized('patch', '/families/31').send({ requestKey: randomUUID(), revision: 0, fields: { FAMPADRE: '02' } }).expect(400);
    expect((await store.all('units')).find(row => row.id === id)).toMatchObject({ code: 'QAX', deleted: true });
  });

  it('aplica los valores de grupo, módulo y multicía a las demás altas y cambios', async () => {
    const parameter = await authorized('post', '/parameters').send({
      requestKey: randomUUID(), code: 'T01', fields: { AGDESCR: 'Parámetro nuevo' }, module: 2,
    }).expect(201);
    expect(parameter.body.data).toMatchObject({ group: '1', company: 0,
      fields: { AGT: '1', AGTIPO: 2, AGTNUM: '1T01' } });
    const family = await authorized('post', '/families').send({
      requestKey: randomUUID(), code: 'T02', fields: { FAMDESCR: 'Familia ficticia', FAMPADRE: '01' },
    }).expect(201);
    expect(family.body.data).toMatchObject({ group: '1', fields: { FAMTNUM: '1T02', FAMPADRE: '01' } });
    const warehouse = await authorized('post', '/warehouses?companyId=1').send({
      requestKey: randomUUID(), code: 'QAT', fields: { CATDESCR: 'Almacén ficticio', CATESCD: true },
    }).expect(201);
    expect(warehouse.body.data).toMatchObject({ company: 1, fields: { CATTIPO: '', CATMULTICIA: 1 } });
    const path = `/warehouses/${warehouse.body.data.id}`;
    await authorized('patch', path).send({
      requestKey: randomUUID(), revision: 1, fields: { CATDESCR: 'Almacén actualizado' },
    }).expect(200);
    const detail = await authorized('get', path).expect(200);
    expect(detail.body.data).toMatchObject({ revision: 2, fields: { CATDESCR: 'Almacén actualizado', CATESCD: true } });
  });
});

