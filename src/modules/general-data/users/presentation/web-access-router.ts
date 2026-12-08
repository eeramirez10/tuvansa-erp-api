import { Router } from 'express';
import { z } from 'zod';
import { webIdentificationPattern } from '../domain/user-directory.js';
import { webSessionLifetimeSeconds } from '../domain/web-session.js';
import { type PostgresWebAccess } from '../infrastructure/postgres-web-access.js';
import { tokenPattern } from '../infrastructure/web-credentials.js';
import { cookieName, noSessionCache, requireSessionOrigin, sessionCookie, sessionToken } from './web-session-http.js';

export const webIdentification = z.string().trim().min(1).max(32).regex(webIdentificationPattern);
const password = z.string().min(6, 'Usa al menos 6 caracteres').max(128);
const group = z.coerce.number().int().min(0).max(41);
const revision = z.number().int().nonnegative();
const userId = z.union([z.uuid(), z.string().regex(/^g-[1-9]\d{0,9}$/)
  .refine(value => Number(value.slice(2)) <= 2147483647)]);
const optionalText = (length: number) => z.string().trim().min(1).max(length).nullable();
const optionalNumber = (maximum: number) => z.number().int().min(0).max(maximum).nullable();
const settings = z.strictObject({
  company: optionalNumber(2147483647), department: optionalNumber(255), multiCompany: optionalNumber(1),
  notes: optionalText(40), hideCosts: z.boolean(), hideBalances: z.boolean(), ownCustomersOnly: z.boolean(),
  parameter: optionalText(4), classifier: z.number().int().min(1).max(9).nullable(),
  printer: optionalText(1000), labelPrinter: optionalNumber(2147483647), supplierClassifiers: optionalText(300),
  captureFrom: z.iso.date().nullable(), captureUntil: z.iso.date().nullable(), store: optionalText(3),
  payrollNumber: optionalText(8), position: optionalText(50),
}).partial();
const profile = z.strictObject({
  identification: webIdentification, name: z.string().trim().min(1).max(46),
  group: z.number().int().min(0).max(41), active: z.boolean(), administrator: z.boolean(),
  settings: settings.optional(),
});
const profileUpdate = z.union([profile.extend({ revision }), z.strictObject({ revision, active: z.literal(false) })]);
const permissionChanges = z.array(z.strictObject({ key: z.string().trim().min(1).max(20), allowed: z.boolean().nullable() }))
  .min(1).max(2000).refine(changes => new Set(changes.map(change => change.key)).size === changes.length);
const userFilters = z.object({
  search: z.string().trim().max(100).default(''), group: group.optional(),
  state: z.enum(['active', 'inactive', 'pending']).optional(),
});

async function findUsers(access: PostgresWebAccess, filters: z.infer<typeof userFilters>) {
  const search = filters.search.toLocaleLowerCase('es-MX');
  return (await access.listUsers()).filter(user =>
    (filters.group === undefined || user.group === filters.group) &&
    (!filters.state || filters.state === (!user.effectiveActive ? 'inactive' : user.configured ? 'active' : 'pending')) &&
    [user.identification, user.legacyIdentification, user.name].some(value => value?.toLocaleLowerCase('es-MX').includes(search)))
    .sort((first, second) => first.identification.localeCompare(second.identification, 'es-MX') || first.id.localeCompare(second.id));
}

export function createWebSessionRouter(access: PostgresWebAccess): Router {
  const router = Router();
  router.use(noSessionCache);
  router.get('/', async (req, res) => {
    const user = await access.authenticate(sessionToken(req));
    res.json({ data: user ? await access.session(user) : null });
  });
  router.post('/', async (req, res) => {
    requireSessionOrigin(req);
    const credentials = z.strictObject({ identification: webIdentification, password: z.string().min(1).max(128) }).parse(req.body);
    const { token, session } = await access.login(credentials.identification, credentials.password, req.ip ?? '', sessionToken(req));
    res.cookie(cookieName, token, { ...sessionCookie, maxAge: webSessionLifetimeSeconds * 1000 });
    res.json({ data: session });
  });
  router.delete('/', async (req, res) => {
    requireSessionOrigin(req);
    await access.logout(sessionToken(req));
    res.clearCookie(cookieName, sessionCookie).status(204).end();
  });
  router.post('/activation', async (req, res) => {
    requireSessionOrigin(req);
    const input = z.strictObject({ token: z.string().regex(tokenPattern), password }).parse(req.body);
    await access.activate(input.token, input.password);
    res.status(204).end();
  });
  return router;
}

export function createUserDirectoryRouter(access: PostgresWebAccess): Router {
  const router = Router();
  router.use(['/users', '/permission-groups'], noSessionCache, async (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') requireSessionOrigin(req);
    res.locals.actor = await access.requireCatalog(sessionToken(req));
    next();
  });
  router.get('/users', async (req, res) => {
    const query = userFilters.extend({
      offset: z.coerce.number().int().nonnegative().default(0), limit: z.coerce.number().int().min(1).max(100).default(25),
      anchor: userId.optional(), direction: z.enum(['previous', 'next']).optional(),
      edge: z.enum(['first', 'last']).optional(),
    }).refine(query => (query.anchor === undefined) === (query.direction === undefined) && !(query.edge && query.anchor)).parse(req.query);
    const users = await findUsers(access, query);
    if (query.edge) {
      const position = query.edge === 'first' ? 0 : users.length - 1;
      const user = users[position];
      res.json({ data: { items: user ? [user] : [], total: users.length, position: user ? position : null } });
      return;
    }
    if (query.anchor && query.direction) {
      const anchor = users.findIndex(user => user.id === query.anchor);
      const position = anchor + (query.direction === 'next' ? 1 : -1);
      const adjacent = anchor >= 0 ? users[position] : undefined;
      res.json({ data: { items: adjacent ? [adjacent] : [], total: users.length, position: adjacent ? position : null } });
      return;
    }
    res.json({ data: { items: users.slice(query.offset, query.offset + query.limit), total: users.length } });
  });
  router.post('/users', async (req, res) => {
    res.status(201).json({ data: await access.createUser(res.locals.actor.id, profile.parse(req.body)) });
  });
  router.get('/users/:userId', async (req, res) => {
    const id = userId.parse(req.params.userId);
    const filters = userFilters.extend({ position: z.literal('true').optional() }).parse(req.query);
    const user = await access.getUserDetail(id);
    if (!filters.position) {
      res.json({ data: user });
      return;
    }
    const users = await findUsers(access, filters);
    const index = users.findIndex(item => item.id === id);
    res.json({ data: { ...user, position: { index: index === -1 ? null : index, total: users.length } } });
  });
  router.patch('/users/:userId', async (req, res) => {
    const { revision: current, ...input } = profileUpdate.parse(req.body);
    const id = userId.parse(req.params.userId);
    const actor = res.locals.actor.id;
    res.json({ data: await ('identification' in input
      ? access.updateUser(actor, id, current, input)
      : access.removeUser(actor, id, current)) });
  });
  router.post('/users/:userId/activation', async (req, res) => {
    const body = z.strictObject({ revision }).parse(req.body);
    res.json({ data: await access.activateUser(res.locals.actor.id, userId.parse(req.params.userId), body.revision) });
  });
  router.get('/permission-groups/:group', async (req, res) => {
    res.json({ data: await access.getGroup(group.parse(req.params.group)) });
  });
  router.patch('/permission-groups/:group', async (req, res) => {
    const body = z.strictObject({ revision, changes: permissionChanges }).parse(req.body);
    res.json({ data: await access.updateGroup(res.locals.actor.id, group.parse(req.params.group), body.revision, body.changes) });
  });
  return router;
}
