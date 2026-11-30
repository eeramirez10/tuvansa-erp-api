import { Router } from 'express';
import { z } from 'zod';
import { ApplicationError } from '../../../../shared/domain/errors/application-error.js';
import type { WebIdentity } from '../../users/domain/user-directory.js';
import { sessionRequired } from '../../users/infrastructure/postgres-web-access.js';
import { noSessionCache, sessionToken } from '../../users/presentation/web-session-http.js';
import { readBehaviors } from '../application/read-behaviors.js';
import { behaviorModules, type ReadBehaviorFlags } from '../domain/behavior.js';

interface BehaviorAccess {
  authenticate(token?: string): Promise<WebIdentity | null>;
  session(user: WebIdentity): Promise<{ capabilities: { generalData: boolean; behaviors: boolean } }>;
}

const queryParameters = z.strictObject({ module: z.enum(behaviorModules).optional() });

export function createBehaviorsRouter(access: BehaviorAccess, readFlags: ReadBehaviorFlags) {
  const router = Router();
  router.use(noSessionCache);
  router.get('/', async (req, res) => {
    const user = await access.authenticate(sessionToken(req));
    if (!user) throw sessionRequired();
    const { capabilities } = await access.session(user);
    if (!capabilities.generalData || !capabilities.behaviors) {
      throw new ApplicationError('Tu grupo no tiene permiso para consultar Comportamientos.', 'GENERAL_DATA_FORBIDDEN', 403);
    }

    const { module } = queryParameters.parse(req.query);
    res.json({ data: await readBehaviors(readFlags, module) });
  });
  return router;
}
