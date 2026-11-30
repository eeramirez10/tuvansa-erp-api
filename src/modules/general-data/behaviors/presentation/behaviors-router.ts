import { Router } from 'express';
import { z } from 'zod';
import { ApplicationError } from '../../../../shared/domain/errors/application-error.js';
import type { WebIdentity } from '../../users/domain/user-directory.js';
import { sessionRequired } from '../../users/infrastructure/postgres-web-access.js';
import { noSessionCache, requireSessionOrigin, sessionToken } from '../../users/presentation/web-session-http.js';
import { readBehaviors } from '../application/read-behaviors.js';
import { behaviorModules, lineDiscountBehaviorPosition, type ReadBehaviorFlags, type SalesDiscountBehaviorStore } from '../domain/behavior.js';

interface BehaviorAccess {
  authenticate(token?: string): Promise<WebIdentity | null>;
  session(user: WebIdentity): Promise<{ capabilities: { generalData: boolean; behaviors: boolean } }>;
}

const queryParameters = z.strictObject({ module: z.enum(behaviorModules).optional() });
const change = z.strictObject({ revision: z.int().nonnegative(), override: z.boolean().nullable() });

export function createBehaviorsRouter(access: BehaviorAccess, readFlags: ReadBehaviorFlags, store?: SalesDiscountBehaviorStore) {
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
    const native = catalog.items.find(item => item.position === lineDiscountBehaviorPosition);
    const pilot = store && native
      ? { ...await store.load(), nativeEnabled: native.enabled, canEdit: user.administrator }
      : undefined;
    res.json({ data: { ...catalog, ...(pilot ? { pilot } : {}) } });
  });
  if (store) router.patch('/5', async (req, res) => {
    requireSessionOrigin(req);
    const user = await requireBehaviorAccess(sessionToken(req));
    if (!user.administrator) {
      throw new ApplicationError('Se requiere un administrador para cambiar Comportamientos web.', 'GENERAL_DATA_FORBIDDEN', 403);
    }
    const input = change.parse(req.body);
    res.json({ data: await store.save(user.id, input.revision, input.override) });
  });
  return router;
}
