import { Router, type Response } from 'express';
import { z } from 'zod';
import { ApplicationError } from '../../../../../shared/domain/errors/application-error.js';
import { requireDocumentBranch } from '../../../../companies/presentation/http/document-branch-access.js';
import type { WebIdentity } from '../../../../general-data/users/domain/user-directory.js';
import { sessionRequired } from '../../../../general-data/users/infrastructure/postgres-web-access.js';
import { requireSessionOrigin } from '../../../../general-data/users/presentation/web-session-http.js';
import type { SealSandboxInvoice } from '../../application/use-cases/seal-sandbox-invoice.js';

const params = z.object({ invoiceId: z.coerce.number().int().positive() });
const request = z.union([
  z.strictObject({ expectedVersion: z.string().regex(/^[a-f0-9]{64}$/), cfdiUse: z.string().regex(/^[A-Z]{1,2}\d{2}$/) }),
  z.strictObject({}).transform(() => undefined),
]);

function actor(res: Response, administratorOnly: boolean) {
  const user = res.locals.webIdentity as WebIdentity | undefined;
  if (!user) throw sessionRequired();
  requireDocumentBranch(1, res);
  if (administratorOnly && !user.administrator) {
    throw new ApplicationError('El timbrado de demostración requiere una sesión de administrador.', 'SANDBOX_STAMP_FORBIDDEN', 403);
  }
  return user;
}

export function createSandboxInvoiceSealRouter(service?: SealSandboxInvoice, administratorOnly = false): Router {
  const router = Router();
  const configured = () => {
    if (!service) throw new ApplicationError('El timbrado de prueba está deshabilitado.', 'SANDBOX_STAMP_DISABLED', 503);
    return service;
  };

  router.post(['/:invoiceId/actions/seal/sandbox', '/:invoiceId/actions/seal/facturama'], async (req, res) => {
    const user = actor(res, administratorOnly);
    requireSessionOrigin(req);
    const { invoiceId } = params.parse(req.params);
    const review = request.parse(req.body ?? {});
    res.set('Cache-Control', 'no-store').json({ data: await configured().execute(invoiceId, user.id, review) });
  });

  router.get(['/:invoiceId/actions/seal/sandbox/xml', '/:invoiceId/actions/seal/facturama/xml'], async (req, res) => {
    actor(res, administratorOnly);
    const { invoiceId } = params.parse(req.params);
    const file = await configured().download(invoiceId);
    res.set('Cache-Control', 'no-store').attachment(`${file.number}-sandbox.xml`).type('application/xml').send(file.xml);
  });
  return router;
}
