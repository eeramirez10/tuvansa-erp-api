import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { requireDocumentBranch } from '../../../companies/presentation/http/document-branch-access.js';
import type { WebIdentity } from '../../users/domain/user-directory.js';
import { sessionRequired } from '../../users/infrastructure/postgres-web-access.js';
import { noSessionCache, requireSessionOrigin, sessionToken } from '../../users/presentation/web-session-http.js';
import { catalogDenied, type Catalogs } from '../application/catalogs.js';
import { catalogDefinitions, catalogKinds, type CatalogAction, type CatalogCapabilities, type CatalogKind } from '../domain/catalog.js';
import { catalogFields, catalogIdentity, parameterModules } from '../domain/catalog-fields.js';

export interface CatalogAccess {
  authenticate(token?: string): Promise<WebIdentity | null>;
  session(user: WebIdentity): Promise<{ capabilities: { catalogs: CatalogCapabilities } }>;
}

const kindSchema = z.enum(catalogKinds);
const branch = z.coerce.number().int().positive().default(1);
const id = z.coerce.number().int().positive();
const group = z.string().trim().toUpperCase().regex(/^[A-Z0-9]?$/);
const module = z.number().int().min(0).max(5);
const filters = z.object({
  companyId: branch,
  group: group.optional(),
  module: z.coerce.number().pipe(module).optional(),
  search: z.string().trim().max(100).default(''),
});
const paging = filters.extend({
  offset: z.coerce.number().int().nonnegative().default(0),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
const values = z.record(z.string().max(25), z.union([z.string(), z.number(), z.boolean(), z.null()]));
const requestKey = z.uuid();
const code = z.string().trim().min(1).max(6);
const change = z.strictObject({ requestKey, revision: z.int().nonnegative() });
const add = z.strictObject({ requestKey, code, group: group.optional(), module: module.optional(), fields: values });
const edit = change.extend({ fields: values });
const duplicate = edit.extend({ code });

export function createCatalogRouter(access: CatalogAccess, catalogs: Catalogs): Router {
  const router = Router();
  const records = Router({ mergeParams: true });
  const requireCatalog: RequestHandler = async (req, res, next) => {
    const kind = kindSchema.parse(req.params.kind);
    if (req.method !== 'GET' && req.method !== 'HEAD') requireSessionOrigin(req);
    const actor = await access.authenticate(sessionToken(req));
    if (!actor) throw sessionRequired();
    const { capabilities } = await access.session(actor);
    const permissions = capabilities.catalogs[kind];
    if (!permissions.open) throw catalogDenied();
    res.locals.userAccess = actor.access;
    const company = requireDocumentBranch(branch.parse(req.query.companyId), res);
    const scope = await catalogs.scope(kind, company);
    res.locals.catalog = { actor: actor.id, kind, permissions, scope };
    next();
  };
  type Context = { actor: string; kind: CatalogKind; permissions: CatalogCapabilities[CatalogKind]; scope: Awaited<ReturnType<Catalogs['scope']>> };
  const context = (locals: Record<string, unknown>, action?: CatalogAction): Context => {
    const value = locals.catalog as Context;
    if (action && !value.permissions.actions[action]) throw catalogDenied();
    return value;
  };

  records.use(noSessionCache, requireCatalog);
  records.get('/schema', (_req, res) => {
    const { kind, permissions, scope } = context(res.locals);
    res.json({ data: { ...scope, label: catalogDefinitions[kind].label, fields: catalogFields[kind],
      codeLength: catalogIdentity[kind].maxLength, permissions, modules: kind === 'parameters' ? parameterModules : [] } });
  });
  records.get('/', async (req, res) => {
    const { kind, permissions, scope } = context(res.locals, 'search');
    const { offset, limit, ...query } = paging.parse(req.query);
    res.json({ data: await catalogs.list(kind, scope.company, catalogs.filter(kind, scope, query, permissions), offset, limit) });
  });
  records.get('/first', async (req, res) => {
    const { kind, permissions, scope } = context(res.locals);
    const query = filters.parse(req.query);
    if (query.search && !permissions.actions.search) throw catalogDenied();
    res.json({ data: await catalogs.detail(kind, scope, query, permissions) });
  });
  records.get('/:id', async (req, res) => {
    const { kind, permissions, scope } = context(res.locals);
    const query = filters.parse(req.query);
    if (query.search && !permissions.actions.search) throw catalogDenied();
    res.json({ data: await catalogs.detail(kind, scope, query, permissions, id.parse(req.params.id)) });
  });
  records.get('/:id/:direction', async (req, res) => {
    const direction = z.enum(['previous', 'next']).parse(req.params.direction);
    const { kind, permissions, scope } = context(res.locals, direction);
    const query = filters.parse(req.query);
    if (query.search && !permissions.actions.search) throw catalogDenied();
    res.json({ data: await catalogs.detail(kind, scope, query, permissions, id.parse(req.params.id), direction) });
  });
  records.post('/', async (req, res) => {
    const { kind, actor, scope, permissions } = context(res.locals, 'create');
    const { requestKey, ...input } = add.parse(req.body);
    res.status(201).json({ data: await catalogs.save(kind, scope, actor, requestKey,
      { action: 'create', ...input, group: input.group ?? scope.defaultGroup }, permissions) });
  });
  records.patch('/:id', async (req, res) => {
    const { kind, actor, scope, permissions } = context(res.locals, 'edit');
    const { requestKey, ...input } = edit.parse(req.body);
    res.json({ data: await catalogs.save(kind, scope, actor, requestKey, { action: 'edit', id: id.parse(req.params.id), ...input }, permissions) });
  });
  records.post('/:id/actions/duplicate', async (req, res) => {
    const { kind, actor, scope, permissions } = context(res.locals, 'duplicate');
    const { requestKey, ...input } = duplicate.parse(req.body);
    res.status(201).json({ data: await catalogs.save(kind, scope, actor, requestKey,
      { action: 'duplicate', id: id.parse(req.params.id), ...input }, permissions) });
  });
  records.post('/:id/actions/remove', async (req, res) => {
    const { kind, actor, scope, permissions } = context(res.locals, 'remove');
    const { requestKey, ...input } = change.parse(req.body);
    res.json({ data: await catalogs.save(kind, scope, actor, requestKey,
      { action: 'remove', id: id.parse(req.params.id), ...input }, permissions) });
  });
  router.use('/:kind', records);
  return router;
}

