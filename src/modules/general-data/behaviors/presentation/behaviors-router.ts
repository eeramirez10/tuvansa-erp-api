import { Router } from 'express';
import { z } from 'zod';
import { ApplicationError } from '../../../../shared/domain/errors/application-error.js';
import type { WebIdentity } from '../../users/domain/user-directory.js';
import { sessionRequired } from '../../users/infrastructure/postgres-web-access.js';
import { noSessionCache, requireSessionOrigin, sessionToken } from '../../users/presentation/web-session-http.js';
import { readBehaviors } from '../application/read-behaviors.js';
import {
  behaviorModules, lineDiscountBehaviorPosition, purchaseOrderRetentionBehaviorPosition, receiveConfirmedPurchaseOrderBehaviorPosition,
  type ReadBehaviorFlags, type WebBehaviorStore,
} from '../domain/behavior.js';

interface BehaviorAccess {
  authenticate(token?: string): Promise<WebIdentity | null>;
  session(user: WebIdentity): Promise<{ capabilities: { generalData: boolean; behaviors: boolean } }>;
}

const queryParameters = z.strictObject({ module: z.enum(behaviorModules).optional() });
const change = z.strictObject({ revision: z.int().nonnegative(), override: z.boolean().nullable() });

export function createBehaviorsRouter(
  access: BehaviorAccess,
  readFlags: ReadBehaviorFlags,
  salesDiscount?: WebBehaviorStore,
  purchaseOrderRetention?: WebBehaviorStore,
  receiveConfirmedPurchaseOrder?: WebBehaviorStore,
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
    const [pilot, retention, confirmed] = await Promise.all([
      setting(lineDiscountBehaviorPosition, salesDiscount),
      setting(purchaseOrderRetentionBehaviorPosition, purchaseOrderRetention),
      setting(receiveConfirmedPurchaseOrderBehaviorPosition, receiveConfirmedPurchaseOrder),
    ]);
    res.json({ data: { ...catalog, pilot, purchaseOrderRetention: retention, receiveConfirmedPurchaseOrder: confirmed } });
  });
  function registerSetting(position: number, store: WebBehaviorStore) {
    router.patch(`/${position}`, async (req, res) => {
      requireSessionOrigin(req);
      const user = await requireBehaviorAccess(sessionToken(req));
      if (!user.administrator) {
        throw new ApplicationError('Se requiere un administrador para cambiar Comportamientos web.', 'GENERAL_DATA_FORBIDDEN', 403);
      }
      const input = change.parse(req.body);
      res.json({ data: await store.save(user.id, input.revision, input.override) });
    });
  }
  if (salesDiscount) registerSetting(lineDiscountBehaviorPosition, salesDiscount);
  if (receiveConfirmedPurchaseOrder) registerSetting(receiveConfirmedPurchaseOrderBehaviorPosition, receiveConfirmedPurchaseOrder);
  if (purchaseOrderRetention) registerSetting(purchaseOrderRetentionBehaviorPosition, purchaseOrderRetention);
  return router;
}
