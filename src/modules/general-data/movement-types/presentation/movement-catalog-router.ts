import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { ApplicationError } from '../../../../shared/domain/errors/application-error.js';
import { sessionRequired } from '../../users/infrastructure/postgres-web-access.js';
import { noSessionCache, requireSessionOrigin, sessionToken } from '../../users/presentation/web-session-http.js';
import type { WebIdentity } from '../../users/domain/user-directory.js';
import type { MovementCatalog } from '../application/movement-catalog.js';
import type { MovementSettings, MovementChanges, MovementFilters } from '../domain/movement-type.js';

export interface GeneralDataAccess {
  authenticate(token?: string): Promise<WebIdentity | null>;
  session(user: WebIdentity): Promise<{ capabilities: {
    generalData: boolean; companyDetails: boolean; movementTypes: boolean;
    movementActions: Record<'next' | 'previous' | 'search' | 'create' | 'edit', boolean>;
  } }>;
}

const company = z.coerce.number().int().min(0).max(1);
const moduleNumber = z.number().int().min(0).max(255);
const filters = z.object({
  search: z.string().trim().max(100).default(''),
  company: company.optional(),
  module: z.coerce.number().pipe(moduleNumber).optional(),
});
const paging = filters.extend({
  offset: z.coerce.number().int().nonnegative().default(0),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
const id = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.int().positive());
const direction = z.enum(['next', 'previous']);
// The legacy key is a two-character code; normalize it before uniqueness checks and persistence.
const newCode = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,2}$/, 'Usa una o dos letras o números.');
const integer = (min: number, max: number) => z.number().int().min(min).max(max);
const decimal = (min: number, max: number) => z.number().min(min).max(max)
  .refine(value => Math.abs(value - Math.round(value * 100) / 100) < 1e-8, 'Usa hasta dos decimales.');
const text = (max: number) => z.string().max(max);
const referenceCode = text(2).trim().toUpperCase();
const byte = integer(0, 255);
const effect = integer(-1, 1);
const settings = z.strictObject({
  description: text(30).trim().min(1), number: integer(0, 2147483647), numberWidth: byte, seriesLength: byte,
  vat: decimal(0, 100), borderVat: decimal(0, 100), exportVat: decimal(0, 100), vatWithholding: decimal(0, 100), incomeWithholding: byte,
  receivablesEffect: effect, inventoryEffect: effect, agentEffect: effect, salesEffect: effect, bankEffect: effect, termEffect: byte,
  warehouse: text(6).trim(), sequenceType: referenceCode, convertTo: referenceCode, franchiseConvertTo: referenceCode,
  businessConvertTo: referenceCode, groupConvertTo: referenceCode, cfd: integer(0, 3),
  acceptsTransfers: z.boolean(), webReservation: z.boolean(), accountMode: byte, account: text(16).trim(),
  format: text(15).trim(), adHoc: z.boolean(), noPadding: z.boolean(), copies: byte,
  length: decimal(0, 9999999999), spacing: decimal(0, 9999999999), topMargin: decimal(0, 9999999999), bottomMargin: decimal(0, 9999999999),
  beforeText: text(15), afterText: text(15), title1: text(15), title2: text(15), title3: text(15), title4: text(15),
  title5: text(15), text1: text(8192), text2: text(8192), users: text(1240),
} satisfies Record<keyof MovementSettings, z.ZodType>).partial()
  .transform(value => Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined)) as MovementChanges);
const requestKey = z.uuid();
const revision = z.int().nonnegative();
const create = z.strictObject({ requestKey, code: newCode, module: moduleNumber, settings });
const edit = z.strictObject({ requestKey, revision, settings });
const duplicate = edit.extend({ code: newCode });
const isFiltered = (query: MovementFilters) => Boolean(query.search || query.company !== undefined || query.module !== undefined);
const ensure = (allowed: boolean) => {
  if (!allowed) throw new ApplicationError('Tu grupo no tiene permiso para esta opción.', 'GENERAL_DATA_FORBIDDEN', 403);
};

export function createMovementCatalogRouter(access: GeneralDataAccess, catalog: MovementCatalog): Router {
  const router = Router();
  const session = async (req: Request) => {
    const actor = await access.authenticate(sessionToken(req));
    if (!actor) throw sessionRequired();
    const { capabilities } = await access.session(actor);
    return { actor, capabilities };
  };

  router.get('/company', noSessionCache, async (req, res) => {
    const { capabilities } = await session(req);
    ensure(capabilities.generalData);
    if (z.object({ contextual: z.literal('true').optional() }).parse(req.query).contextual) {
      ensure(capabilities.companyDetails);
    }
    res.json({ data: await catalog.company() });
  });

  const movements = Router();
  const requireCatalog: RequestHandler = async (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') requireSessionOrigin(req);
    const { actor, capabilities } = await session(req);
    ensure(capabilities.movementTypes);
    res.locals.actor = actor.id;
    res.locals.actions = capabilities.movementActions;
    next();
  };
  movements.use(noSessionCache, requireCatalog);
  movements.get('/', async (req, res) => {
    ensure(res.locals.actions.search);
    const { limit, offset, ...query } = paging.parse(req.query);
    res.json({ data: await catalog.list(query, limit, offset) });
  });
  movements.get('/first', async (_req, res) => {
    res.json({ data: await catalog.first() });
  });
  movements.get('/:id', async (req, res) => {
    const query = filters.parse(req.query);
    if (isFiltered(query)) ensure(res.locals.actions.search);
    res.json({ data: await catalog.get(id.parse(req.params.id), query) });
  });
  movements.get('/:id/:direction', async (req, res) => {
    const step = direction.parse(req.params.direction);
    ensure(res.locals.actions[step]);
    const query = filters.parse(req.query);
    if (isFiltered(query)) ensure(res.locals.actions.search);
    res.json({ data: await catalog.adjacent(id.parse(req.params.id), step, query) });
  });
  movements.post('/', async (req, res) => {
    ensure(res.locals.actions.create);
    const { requestKey: key, ...input } = create.parse(req.body);
    res.status(201).json({ data: await catalog.save(res.locals.actor, key, { action: 'create', ...input }) });
  });
  movements.patch('/:id', async (req, res) => {
    ensure(res.locals.actions.edit);
    const { requestKey: key, ...input } = edit.parse(req.body);
    res.json({ data: await catalog.save(res.locals.actor, key, { action: 'edit', id: id.parse(req.params.id), ...input }) });
  });
  movements.post('/:id/actions/duplicate', async (req, res) => {
    ensure(res.locals.actions.create);
    const { requestKey: key, ...input } = duplicate.parse(req.body);
    res.status(201).json({ data: await catalog.save(res.locals.actor, key, { action: 'duplicate', id: id.parse(req.params.id), ...input }) });
  });
  router.use('/movement-types', movements);
  return router;
}
