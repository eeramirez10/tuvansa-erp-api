import { Router } from 'express';
import { z } from 'zod';
import { ApplicationError } from '../../../../shared/domain/errors/application-error.js';
import type { WebIdentity } from '../../users/domain/user-directory.js';
import { sessionRequired } from '../../users/infrastructure/postgres-web-access.js';
import { noSessionCache, requireSessionOrigin, sessionToken } from '../../users/presentation/web-session-http.js';
import { readBehaviors } from '../application/read-behaviors.js';
import { behaviorOptions, webBehaviorConsumers } from '../domain/behavior-options.js';
import {
  behaviorModules, dedicatedBehaviorPositions, lineDiscountBehaviorPosition, purchaseOrderRetentionBehaviorPosition, receiveConfirmedPurchaseOrderBehaviorPosition,
  type BehaviorCatalogStore, type ReadBehaviorFlags, type WebBehaviorStore,
} from '../domain/behavior.js';

interface BehaviorAccess {
  authenticate(token?: string): Promise<WebIdentity | null>;
  session(user: WebIdentity): Promise<{ capabilities: { generalData: boolean; behaviors: boolean } }>;
}

const queryParameters = z.strictObject({ module: z.enum(behaviorModules).optional() });
const change = z.strictObject({ revision: z.int().nonnegative(), override: z.boolean().nullable(), requestKey: z.uuid().optional() });

export function createBehaviorsRouter(
  access: BehaviorAccess,
  readFlags: ReadBehaviorFlags,
  salesDiscount?: WebBehaviorStore,
  purchaseOrderRetention?: WebBehaviorStore,
  receiveConfirmedPurchaseOrder?: WebBehaviorStore,
  behaviorCatalog?: BehaviorCatalogStore,
): Router {
  const router = Router();
  router.use(noSessionCache);
  async function requireBehaviorAccess(token: string | undefined) {
    const user = await access.authenticate(token);
    if (!user) throw sessionRequired();
    const { capabilities } = await access.session(user);
    if (!capabilities.generalData || !capabilities.behaviors) {
      throw new ApplicationError('Tu grupo no tiene permiso para consultar Comportamientos.', 'GENERAL_DATA_FORBIDDEN', 403);
    }

    return user;
  }

  router.get('/', async (req, res) => {
    const user = await requireBehaviorAccess(sessionToken(req));
    const { module } = queryParameters.parse(req.query);
    const catalog = await readBehaviors(readFlags, module);
    async function setting(position: number, store?: WebBehaviorStore) {
      const native = catalog.items.find(item => item.position === position);
      if (store && native) return { ...await store.load(), nativeEnabled: native.enabled, canEdit: user.administrator };
    }
    const [pilot, retention, confirmed, saved] = await Promise.all([
      setting(lineDiscountBehaviorPosition, salesDiscount),
      setting(purchaseOrderRetentionBehaviorPosition, purchaseOrderRetention),
      setting(receiveConfirmedPurchaseOrderBehaviorPosition, receiveConfirmedPurchaseOrder),
      behaviorCatalog?.load(),
    ]);
    const dedicated = new Map([
      [lineDiscountBehaviorPosition, pilot], [receiveConfirmedPurchaseOrderBehaviorPosition, confirmed],
      [purchaseOrderRetentionBehaviorPosition, retention],
    ]);
    const items = catalog.items.map(item => {
      const existing = dedicated.get(item.position);
      const generic = saved && !dedicatedBehaviorPositions.includes(item.position)
        ? { ...(saved.get(item.position) ?? { revision: 0, override: null }), nativeEnabled: item.enabled, canEdit: user.administrator }
        : undefined;
      const setting = existing ?? generic;
      return setting ? { ...item, setting, appliesInWeb: webBehaviorConsumers.has(item.position) } : item;
    });
    res.json({ data: { ...catalog, items, pilot, purchaseOrderRetention: retention, receiveConfirmedPurchaseOrder: confirmed } });
  });
  async function requireEditor(token: string | undefined) {
    const user = await requireBehaviorAccess(token);
    if (!user.administrator) {
      throw new ApplicationError('Se requiere un administrador para cambiar Comportamientos web.', 'GENERAL_DATA_FORBIDDEN', 403);
    }
    return user;
  }
  function registerSetting(position: number, store: WebBehaviorStore) {
    router.patch(`/${position}`, async (req, res) => {
      requireSessionOrigin(req);
      const user = await requireEditor(sessionToken(req));
      const input = change.parse(req.body);
      res.json({ data: await store.save(user.id, input.revision, input.override, input.requestKey) });
    });
  }
  if (salesDiscount) registerSetting(lineDiscountBehaviorPosition, salesDiscount);
  if (receiveConfirmedPurchaseOrder) registerSetting(receiveConfirmedPurchaseOrderBehaviorPosition, receiveConfirmedPurchaseOrder);
  if (purchaseOrderRetention) registerSetting(purchaseOrderRetentionBehaviorPosition, purchaseOrderRetention);
  if (behaviorCatalog) router.patch('/:position', async (req, res) => {
    requireSessionOrigin(req);
    const user = await requireEditor(sessionToken(req));
    const position = z.string().regex(/^[1-9]\d{0,2}$/).transform(Number)
      .refine(value => !dedicatedBehaviorPositions.includes(value) && behaviorOptions.some(option => option[0] === value))
      .parse(req.params.position);
    const { revision, override, requestKey } = change.parse(req.body);
    res.json({ data: await behaviorCatalog.save(position, user.id, revision, override, requestKey) });
  });
  return router;
}
