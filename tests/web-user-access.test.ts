import { PGlite } from '@electric-sql/pglite';
import cors from 'cors';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { behaviorPermission } from '../src/modules/general-data/behaviors/domain/behavior.js';
import type { LegacyUserDirectory, NativeUser } from '../src/modules/general-data/users/domain/user-directory.js';
import { duplicatePolicyLiabilityPermission, mexicoPurchaseCapturePermissions, userActionPermissions, type UserAction } from '../src/modules/general-data/users/domain/user-directory.js';
import { legacyUserDirectory } from '../src/modules/general-data/users/infrastructure/legacy-user-directory.js';
import { PostgresWebAccess } from '../src/modules/general-data/users/infrastructure/postgres-web-access.js';
import { hashPassword, tokenDigest } from '../src/modules/general-data/users/infrastructure/web-credentials.js';
import { createUserDirectoryRouter, createWebSessionRouter } from '../src/modules/general-data/users/presentation/web-access-router.js';
import { legacyMysqlPool } from '../src/shared/infrastructure/database/legacy-mysql-pool.js';
import type { PostgresConnectionFactory } from '../src/shared/infrastructure/database/postgres-pool.js';
import { errorHandler } from '../src/shared/infrastructure/http/error-handler.js';
import { postgresWriteBoundary } from '../src/shared/infrastructure/http/postgres-write-boundary.js';

const db = new PGlite();
let available = Promise.resolve();
const connect: PostgresConnectionFactory = async () => {
  const ready = available;
  let release!: () => void;
  available = new Promise<void>(resolve => { release = resolve; });
  await ready;
  return {
    query: async <T extends object>(sql: string, values?: unknown[]) => {
      if (values) return db.query<T>(sql, values);
      return { rows: (await db.exec(sql)).at(-1)?.rows as T[] ?? [] };
    },
    release,
  };
};
const admin: NativeUser = { legacyId: 1, identification: 'admin', name: 'Administrador de prueba', group: 0, active: true, shared: false };
const approver: NativeUser = {
  legacyId: 21, identification: 'comprueba', name: 'Usuario de German', group: 18, active: true, shared: true,
  details: {
    company: 1, department: 2, multiCompany: 0, notes: 'Perfil de prueba',
    hideCosts: true, hideBalances: false, ownCustomersOnly: true,
    parameter: null, printer: null, labelPrinter: null, supplierClassifiers: null,
    captureFrom: '2026-01-01', captureUntil: null, store: '01', payrollNumber: null, position: null,
  },
};
const duplicate = { ...approver, legacyId: 25, identification: 'ADMIN', active: false };
let supervisorRequired = false;
let deniedUserAction: UserAction | undefined;
const native: LegacyUserDirectory = {
  users: async () => [admin, approver, duplicate],
  user: async id => [admin, approver, duplicate].find(user => user.legacyId === id),
  permissions: async (group, keys) => [
    { key: 'INICIO13', label: 'Datos Generales', allowed: false, requiresSupervisor: false, module: 'Inicio' },
    { key: 'MCATALOGOS8', label: 'Usuarios', allowed: group === 0, requiresSupervisor: false, module: 'Catálogos' },
    { key: behaviorPermission, label: 'Comportamientos', allowed: group === 0, requiresSupervisor: false, module: 'Datos Generales' },
    ...Object.entries(userActionPermissions).map(([action, key]) => ({
      key, label: action, allowed: group === 0 && action !== deniedUserAction, requiresSupervisor: false, module: 'Catálogos',
    })),
    { key: 'MPED5', label: 'Autorizar', allowed: group === 18, requiresSupervisor: supervisorRequired, module: 'Pedidos' },
    { key: duplicatePolicyLiabilityPermission, label: 'Duplicar pasivo', allowed: false, requiresSupervisor: false, module: 'Contabilidad' },
    { key: 'SUP', label: 'Operación con firma', allowed: true, requiresSupervisor: true, module: 'Ventas' },
  ].filter(item => !keys || keys.includes(item.key)),
};
const access = new PostgresWebAccess(native, connect);
const app = express().use(express.json()).use('/api', postgresWriteBoundary)
  .use('/api/session', createWebSessionRouter(access))
  .use('/api/general-data', createUserDirectoryRouter(access)).use(errorHandler);
const route = '/api/general-data/users';
const groups = '/api/general-data/permission-groups';
const password = 'Pru6#1';
let adminCookie = '';
const cookieToken = (cookie: string) => cookie.split('=')[1]!;
const host = 'localhost:5173';
const origin = `http://${host}`;

function change(method: 'post' | 'patch' | 'delete', path: string, cookie?: string) {
  const operation = request(app)[method](path).set('Host', host).set('Origin', origin);
  return cookie ? operation.set('Cookie', cookie) : operation;
}

async function login(identification: string) {
  const response = await change('post', '/api/session').send({ identification, password }).expect(200);
  const cookies = response.headers['set-cookie'] as unknown as string[];
  expect(cookies[0]).toMatch(/^tuvansa_session=[A-Za-z0-9_-]{43};/);
  expect(cookies[0]).toContain('Max-Age=28800;');
  expect(cookies[0]).toContain('Path=/;');
  expect(cookies[0]).toContain('HttpOnly');
  expect(cookies[0]).toContain('SameSite=Strict');
  return cookies[0]!.split(';')[0]!;
}

beforeAll(async () => {
  await expect(access.bootstrapAdministrator(1)).rejects.toMatchObject({ code: 'WEB_IDENTIFICATION_IN_USE' });
  const { token } = await access.bootstrapAdministrator(1, 'administrador-web');
  await expect(access.bootstrapAdministrator(21)).rejects.toMatchObject({ code: 'WEB_ADMIN_EXISTS' });
  await change('post', '/api/session/activation').send({ token, password: password.slice(0, -1) })
    .expect(400).expect(({ body }) => expect(body.error.code).toBe('VALIDATION_ERROR'));
  await change('post', '/api/session/activation').send({ token, password }).expect(204);
  await change('post', '/api/session/activation').send({ token, password }).expect(400);
  adminCookie = await login('ADMINISTRADOR-WEB');
}, 30_000);

afterAll(async () => { await db.close(); });

it('mantiene un vencimiento fijo de ocho horas y respeta el plazo de las sesiones anteriores', async () => {
  const cookie = await login('administrador-web');
  const digest = tokenDigest(cookieToken(cookie));
  const session = () => request(app).get('/api/session').set('Cookie', cookie).expect(200);
  const deadline = async () => (await db.query<{ idle_until: Date; expires_at: Date; seconds: number }>(`
    SELECT idle_until, expires_at, extract(epoch FROM expires_at - now())::float8 AS seconds
    FROM tuvansa.web_sessions WHERE digest=$1`, [digest])).rows[0]!;
  const issued = await deadline();
  expect(issued.idle_until).toEqual(issued.expires_at);
  expect(issued.seconds).toBeGreaterThan(28795);
  expect(issued.seconds).toBeLessThanOrEqual(28800);

  const ageSession = (interval: string) => db.query(`UPDATE tuvansa.web_sessions
    SET idle_until=idle_until-$2::interval, expires_at=expires_at-$2::interval WHERE digest=$1`, [digest, interval]);
  await ageSession('31 minutes');
  const aged = await deadline();
  const stillActive = await session();
  expect(stillActive.body.data.user.legacyId).toBe(1);
  expect(stillActive.headers['set-cookie']).toBeUndefined();
  expect((await deadline()).idle_until).toEqual(aged.idle_until);
  expect((await deadline()).expires_at).toEqual(aged.expires_at);

  await ageSession('7 hours 28 minutes');
  expect((await session()).body.data.user.legacyId).toBe(1);
  await ageSession('1 minute');
  expect((await session()).body).toEqual({ data: null });

  const legacyCookie = await login('administrador-web');
  const legacyDigest = tokenDigest(cookieToken(legacyCookie));
  const legacySession = () => request(app).get('/api/session').set('Cookie', legacyCookie).expect(200);
  const stored = await db.query<{ idle_until: Date }>(`UPDATE tuvansa.web_sessions
    SET idle_until=now()+interval '10 minutes' WHERE digest=$1 RETURNING idle_until`, [legacyDigest]);
  expect((await legacySession()).body.data.user.legacyId).toBe(1);
  expect((await db.query('SELECT idle_until FROM tuvansa.web_sessions WHERE digest=$1', [legacyDigest])).rows).toEqual(stored.rows);
  await db.query('UPDATE tuvansa.web_sessions SET idle_until=now() WHERE digest=$1', [legacyDigest]);
  expect((await legacySession()).body).toEqual({ data: null });
});

it('habilita las altas de Compras por separado y aplica la revocación a la sesión abierta', async () => {
  const group = 38;
  await db.query(`INSERT INTO tuvansa.web_users(id,identification,name,group_id,password_hash) VALUES ($1,$2,$3,$4,$5)`,
    ['qa-compras', 'qa-compras', 'Compras QA', group, await hashPassword(password)]);
  const cookie = await login('qa-compras');
  const identity = await access.authenticate(cookieToken(cookie));
  expect(identity).toBeTruthy();
  const refresh = () => request(app).get('/api/session').set('Cookie', cookie).expect(200);
  expect((await refresh()).body.data.capabilities).toMatchObject({
    captureMexicoPurchaseOrders: false, captureMexicoPurchaseReceptions: false,
  });
  const path = `${groups}/${group}`;
  const lookup = await request(app).get(path).set('Cookie', adminCookie).expect(200);
  expect(lookup.body.data.items).toEqual(expect.arrayContaining([
    expect.objectContaining({ key: mexicoPurchaseCapturePermissions.order, allowed: false }),
    expect.objectContaining({ key: mexicoPurchaseCapturePermissions.reception, allowed: false }),
  ]));
  const grant = (revision: number, key: string, allowed: boolean) => change('patch', path, adminCookie)
    .send({ revision, changes: [{ key, allowed }] }).expect(200);
  const orders = await grant(lookup.body.data.revision, mexicoPurchaseCapturePermissions.order, true);
  expect((await refresh()).body.data.capabilities).toMatchObject({
    captureMexicoPurchaseOrders: true, captureMexicoPurchaseReceptions: false,
  });
  await expect(access.requireMexicoPurchaseCapture(identity!, 'reception')).rejects.toMatchObject({ code: 'PURCHASE_CAPTURE_FORBIDDEN' });
  const revoked = await grant(orders.body.data.revision, mexicoPurchaseCapturePermissions.order, false);
  await grant(revoked.body.data.revision, mexicoPurchaseCapturePermissions.reception, true);
  expect((await refresh()).body.data.capabilities).toMatchObject({
    captureMexicoPurchaseOrders: false, captureMexicoPurchaseReceptions: true,
  });
  await expect(access.requireMexicoPurchaseCapture(identity!, 'order')).rejects.toMatchObject({ code: 'PURCHASE_CAPTURE_FORBIDDEN' });
  await expect(access.requireMexicoPurchaseCapture(identity!, 'reception')).resolves.toBeUndefined();
});

it('identifica MPED5 como permiso de Pedidos cuando German deja el módulo vacío', async () => {
  const execute = vi.spyOn(legacyMysqlPool, 'execute').mockResolvedValueOnce([[
    { key: 'MPED5', label: 'Autorizar', module: '', allowed: 0, requiresSupervisor: 0 },
  ], []]);
  try {
    await expect(legacyUserDirectory.permissions(1, ['MPED5'])).resolves.toEqual([
      { key: 'MPED5', label: 'Autorizar', module: 'Pedidos', allowed: false, requiresSupervisor: false },
    ]);
  } finally {
    execute.mockRestore();
  }
});

describe('Usuarios y permisos con PostgreSQL aislado', () => {
  it('protege el catálogo, filtra el directorio y conserva sólo datos de perfil', async () => {
    await request(app).get(route).expect(401);
    const result = await request(app).get(route).query({ search: 'german', group: 18, state: 'pending' }).set('Cookie', adminCookie).expect(200);
    expect(result.body.data).toMatchObject({ total: 1, items: [{ id: 'g-21', legacyId: 21, shared: true }] });
    expect(result.body.data.items[0]).not.toHaveProperty('password');
    expect(result.body.data.items[0]).not.toHaveProperty('legacyDetails');
    expect(result.headers['cache-control']).toBe('no-store');
    await change('post', route, adminCookie).set('Origin', 'https://otro.example').send({}).expect(403);
    const session = await request(app).get('/api/session').set('Cookie', adminCookie).expect(200);
    expect(session.body.data.capabilities).toMatchObject({
      generalData: true, companyDetails: false, behaviors: true, movementTypes: false, users: true, authorizeOrders: false,
      movementActions: { next: false, previous: false, search: false, create: false, edit: false, remove: false },
      userActions: { create: true, edit: true, remove: true, activation: true, fingerprints: true },
    });
    const raw = await db.query<{ digest: string }>('SELECT digest FROM tuvansa.web_sessions');
    expect(raw.rows).toContainEqual({ digest: tokenDigest(cookieToken(adminCookie)) });
    expect(raw.rows).not.toContainEqual({ digest: cookieToken(adminCookie) });
  });

  it('protege la ficha exacta y conserva la posición de los vecinos a través de páginas', async () => {
    await request(app).get(`${route}/g-21`).expect(401);
    const detail = await request(app).get(`${route}/g-21`).set('Cookie', adminCookie).expect(200);
    expect(detail.body.data).toMatchObject({ id: 'g-21', revision: 0, legacyDetails: approver.details, activationExpiresAt: null });
    expect(detail.body.data).not.toHaveProperty('password');
    expect(detail.headers['cache-control']).toBe('no-store');
    await request(app).get(`${route}/g-999`).set('Cookie', adminCookie).expect(404);

    const byGroup = (query: object) => request(app).get(route).query({ group: 18, limit: 1, ...query }).set('Cookie', adminCookie);
    const first = await byGroup({}).expect(200);
    expect(first.body.data).toMatchObject({ total: 2, items: [{ id: 'g-25' }] });
    const edge = await byGroup({ edge: 'last' }).expect(200);
    expect(edge.body.data).toMatchObject({ total: 2, position: 1, items: [{ id: 'g-21' }] });
    const selected = await request(app).get(`${route}/g-21`).query({ position: true, group: 18 }).set('Cookie', adminCookie).expect(200);
    expect(selected.body.data.position).toEqual({ total: 2, index: 1 });
    const next = await byGroup({ anchor: 'g-25', direction: 'next' }).expect(200);
    expect(next.body.data).toMatchObject({ total: 2, position: 1, items: [{ id: 'g-21' }] });
    const previous = await byGroup({ anchor: 'g-21', direction: 'previous' }).expect(200);
    expect(previous.body.data).toMatchObject({ position: 0, items: [{ id: 'g-25' }] });
    const last = await byGroup({ anchor: 'g-21', direction: 'next' }).expect(200);
    expect(last.body.data).toEqual({ items: [], total: 2, position: null });
    await byGroup({ anchor: 'g-21' }).expect(400);
  });

  it('guarda las restricciones por usuario y las aplica sin volver a iniciar sesión', async () => {
    const profile = { identification: 'reglas-web', name: 'Reglas de prueba', group: 18, active: true, administrator: false };
    const settings = { hideCosts: true, hideBalances: true, ownCustomersOnly: true, classifier: 3, parameter: '201' };
    await change('post', route, adminCookie).send({ ...profile, settings: { ownCustomersOnly: true } })
      .expect(400).expect(({ body }) => expect(body.error.code).toBe('WEB_USER_CLIENT_SCOPE_REQUIRED'));
    const created = (await change('post', route, adminCookie).send({ ...profile, settings }).expect(201)).body.data;
    const path = `${route}/${created.id}`;
    const token = (await change('post', `${path}/activation`, adminCookie).send({ revision: 1 }).expect(200)).body.data.token;
    await change('post', '/api/session/activation').send({ token, password }).expect(204);
    const cookie = await login(profile.identification);
    const session = () => request(app).get('/api/session').set('Cookie', cookie).expect(200);
    expect((await session()).body.data.user.access).toMatchObject(settings);
    await change('patch', path, adminCookie).send({ ...profile, revision: 3, settings: { hideCosts: false } }).expect(200);
    expect((await session()).body.data.user.access).toMatchObject({ ...settings, hideCosts: false });
    expect((await request(app).get(path).set('Cookie', adminCookie).expect(200)).body.data.settings)
      .toMatchObject({ ...settings, hideCosts: false });
  });

  it('activa usuarios de German y comprueba MPED5 vigente en cada operación', async () => {
    const response = await change('post', `${route}/g-21/activation`, adminCookie).send({ revision: 0 }).expect(200);
    const { token } = response.body.data;
    const stored = await db.query<{ digest: string }>('SELECT digest FROM tuvansa.web_activations');
    expect(stored.rows).toContainEqual({ digest: tokenDigest(token) });
    const pending = await request(app).get(`${route}/g-21`).set('Cookie', adminCookie).expect(200);
    expect(Date.parse(pending.body.data.activationExpiresAt)).toBeGreaterThan(Date.now());
    expect(pending.body.data).not.toHaveProperty('token');
    await change('post', '/api/session/activation').send({ token, password }).expect(204);
    const approverCookie = await login('comprueba');
    await request(app).get(route).set('Cookie', approverCookie).expect(403);
    await request(app).get(`${route}/g-21`).set('Cookie', approverCookie).expect(403);
    const actor = () => access.orderActor(cookieToken(approverCookie));
    await expect(actor()).resolves.toMatchObject({ webUserId: 'g-21', userId: 21, userIdentification: 'comprueba' });
    const rewrite = (revision: number, allowed: boolean | null) => change('patch', `${groups}/18`, adminCookie)
      .send({ revision, changes: [{ key: 'MPED5', allowed }] });
    await rewrite(0, false).expect(200);
    await expect(actor()).rejects.toMatchObject({ code: 'ORDER_APPROVER_FORBIDDEN' });
    await rewrite(0, true).expect(409);
    await rewrite(1, null).expect(200);
    await expect(actor()).resolves.toMatchObject({ userId: 21 });
    const liabilityActor = () => access.policyLiabilityActor(cookieToken(approverCookie));
    await expect(liabilityActor()).rejects.toMatchObject({ code: 'POLICY_LIABILITY_FORBIDDEN' });
    await change('patch', `${groups}/18`, adminCookie)
      .send({ revision: 2, changes: [{ key: duplicatePolicyLiabilityPermission, allowed: true }] }).expect(200);
    await expect(liabilityActor()).resolves.toEqual({ id: 'g-21', legacyId: 21 });
    await change('patch', `${groups}/18`, adminCookie)
      .send({ revision: 3, changes: [{ key: duplicatePolicyLiabilityPermission, allowed: null }] }).expect(200);
    await expect(liabilityActor()).rejects.toMatchObject({ code: 'POLICY_LIABILITY_FORBIDDEN' });
    supervisorRequired = true;
    try { await expect(actor()).rejects.toMatchObject({ code: 'ORDER_SUPERVISOR_REQUIRED' }); }
    finally { supervisorRequired = false; }
    await change('delete', '/api/session', approverCookie).expect(204);
    await expect(actor()).rejects.toMatchObject({ code: 'WEB_SESSION_REQUIRED' });
    const fresh = await login('comprueba');
    approver.active = false;
    try { await expect(access.orderActor(cookieToken(fresh))).rejects.toMatchObject({ code: 'WEB_SESSION_REQUIRED' }); }
    finally { approver.active = true; }
    await expect(access.orderActor(cookieToken(fresh))).rejects.toMatchObject({ code: 'WEB_SESSION_REQUIRED' });
  });

  it('gestiona altas web, edita la cuenta y revoca sesiones por baja o restablecimiento', async () => {
    const profile = { identification: 'personal-web', name: 'Cuenta de prueba', group: 41, active: true, administrator: false };
    const created = (await change('post', route, adminCookie).send(profile).expect(201)).body.data;
    expect(created).toMatchObject({ revision: 1, legacyId: null, configured: false, group: 41 });
    const detail = await request(app).get(`${route}/${created.id}`).set('Cookie', adminCookie).expect(200);
    expect(detail.body.data).toMatchObject({ legacyDetails: null, activationExpiresAt: null });
    await change('post', route, adminCookie).send({ ...profile, identification: 'ADMIN' }).expect(409);
    const path = `${route}/${created.id}`;
    const activate = async (revision: number) => {
      const activation = await change('post', `${path}/activation`, adminCookie).send({ revision }).expect(200);
      await change('post', '/api/session/activation').send({ token: activation.body.data.token, password }).expect(204);
    };
    await activate(1);
    const accountCookie = await login(profile.identification);
    const hash = (await db.query<{ password_hash: string }>('SELECT password_hash FROM tuvansa.web_users WHERE id=$1', [created.id])).rows[0]?.password_hash;
    expect(hash).toMatch(/^scrypt:[0-9a-f]{32}:[0-9a-f]{128}$/);
    expect(hash).not.toBe(await hashPassword(password));
    await change('patch', `${groups}/41`, adminCookie).send({ revision: 0, changes: [{ key: 'MPED5', allowed: true }] }).expect(200);
    await expect(access.orderActor(cookieToken(accountCookie))).resolves.toMatchObject({ webUserId: created.id, userName: profile.name });
    await activate(3);
    await expect(access.orderActor(cookieToken(accountCookie))).rejects.toMatchObject({ code: 'WEB_SESSION_REQUIRED' });
    const afterReset = await login(profile.identification);
    deniedUserAction = 'remove';
    try {
      await change('patch', path, adminCookie).send({ ...profile, active: false, revision: 5 }).expect(403);
      await change('patch', path, adminCookie).send({ active: false, revision: 5 }).expect(403);
    } finally { deniedUserAction = undefined; }
    deniedUserAction = 'edit';
    try {
      await change('patch', path, adminCookie).send({ active: false, revision: 5 }).expect(200);
    } finally { deniedUserAction = undefined; }
    await expect(access.orderActor(cookieToken(afterReset))).rejects.toMatchObject({ code: 'WEB_SESSION_REQUIRED' });
    await change('patch', path, adminCookie).send({ ...profile, revision: 5 }).expect(409);
  });

  it('conserva el último administrador, bloquea supervisor y detecta escrituras simultáneas', async () => {
    await change('patch', `${route}/g-1`, adminCookie).send({
      revision: 3, identification: 'administrador-web', name: admin.name, group: 0, active: false, administrator: true,
    }).expect(409).expect(({ body }) => expect(body.error.code).toBe('WEB_LAST_ADMIN'));
    const patch = (key: string) => change('patch', `${groups}/40`, adminCookie).send({ revision: 0, changes: [{ key, allowed: true }] });
    await patch('SUP').expect(400);
    const results = await Promise.all([patch('MPED5'), patch('INICIO13')]);
    expect(results.map(result => result.status).sort()).toEqual([200, 409]);
    const result = await change('patch', `${groups}/0`, adminCookie).send({ revision: 1, changes: [{ key: 'INICIO13', allowed: null }] }).expect(409);
    expect(result.body.error.code).toBe('WEB_LAST_ADMIN');
    expect((await db.query('SELECT 1 FROM tuvansa.schema_migrations WHERE id=\'002_web_users\'')).rows).toHaveLength(1);
    expect((await db.query('SELECT 1 FROM tuvansa.web_access_changes')).rows.length).toBeGreaterThan(10);
  });
});

it('acepta la sesión de Firebase con una cookie particionada y la revoca al cerrar sesión', async () => {
  const frontend = 'https://tuvansa-erp.web.app';
  const publicApiPath = '/tuvansa-erp-api/api';
  const rejectedOrigin = 'https://otro.example';
  vi.stubEnv('WEB_SESSION_ORIGIN', frontend);
  vi.stubEnv('WEB_SESSION_CROSS_ORIGIN_PATH', publicApiPath);
  vi.resetModules();
  try {
    const [{ webSessionCors }, routes, { errorHandler: betaErrorHandler }] = await Promise.all([
      import('../src/modules/general-data/users/presentation/web-session-http.js'),
      import('../src/modules/general-data/users/presentation/web-access-router.js'),
      import('../src/shared/infrastructure/http/error-handler.js'),
    ]);
    const beta = express().use(cors(webSessionCors)).use(express.json())
      .use('/api/session', routes.createWebSessionRouter(access))
      .use('/api/general-data', routes.createUserDirectoryRouter(access)).use(betaErrorHandler);
    const preflight = (site: string) => request(beta).options('/api/session').set('Origin', site)
      .set('Access-Control-Request-Method', 'POST').set('Access-Control-Request-Headers', 'content-type,ngrok-skip-browser-warning');
    await preflight(frontend).expect(204)
      .expect('Access-Control-Allow-Origin', frontend)
      .expect('Access-Control-Allow-Credentials', 'true')
      .expect('Access-Control-Allow-Headers', /ngrok-skip-browser-warning/);
    const denied = await preflight(rejectedOrigin);
    expect(denied.headers).not.toHaveProperty('access-control-allow-origin');
    expect(denied.headers).not.toHaveProperty('access-control-allow-credentials');

    const authenticate = (site: string) => request(beta).post('/api/session').set('Origin', site)
      .send({ identification: 'administrador-web', password });
    await authenticate(rejectedOrigin).expect(403);
    const loggedIn = await authenticate(frontend).expect(200)
      .expect('Access-Control-Allow-Origin', frontend).expect('Access-Control-Allow-Credentials', 'true');
    const [setCookie] = loggedIn.headers['set-cookie'] as unknown as string[];
    expect(setCookie).toMatch(/^__Secure-tuvansa_session_beta=[A-Za-z0-9_-]{43};/);
    expect(setCookie).toEqual(expect.stringContaining(`Path=${publicApiPath}`));
    for (const attribute of ['Max-Age=28800', 'HttpOnly', 'Secure', 'SameSite=None', 'Partitioned']) {
      expect(setCookie).toContain(`; ${attribute}`);
    }
    expect(setCookie).not.toContain('Domain=');
    const cookie = setCookie!.split(';')[0]!;
    const authenticated = () => request(beta).get('/api/session').set('Origin', frontend).set('Cookie', cookie);
    expect((await authenticated().expect(200)).body.data.user.legacyId).toBe(1);
    await request(beta).get(route).set('Origin', frontend).set('Cookie', cookie).expect(200);
    await request(beta).delete('/api/session').set('Origin', rejectedOrigin).set('Cookie', cookie).expect(403);
    const loggedOut = await request(beta).delete('/api/session').set('Origin', frontend).set('Cookie', cookie).expect(204);
    expect(loggedOut.headers['set-cookie'][0]).toContain(`Path=${publicApiPath}`);
    expect(loggedOut.headers['set-cookie'][0]).toContain('Partitioned');
    expect(loggedOut.headers['set-cookie'][0]).toMatch(/^__Secure-tuvansa_session_beta=;/);
    expect((await authenticated().expect(200)).body).toEqual({ data: null });
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
}, 15_000);
