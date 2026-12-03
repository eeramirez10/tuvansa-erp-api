import { Router } from 'express';
import express from 'express';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import type { SealSandboxInvoice } from '../src/modules/sales/invoicing/application/use-cases/seal-sandbox-invoice.js';
import { createSandboxInvoiceSealRouter } from '../src/modules/sales/invoicing/presentation/http/sandbox-invoice-seal-routes.js';
import { errorHandler } from '../src/shared/infrastructure/http/error-handler.js';

it.each(['facturama', 'sandbox'])('requiere administración en producción para la ruta %s', async endpoint => {
  const execute = vi.fn();
  const app = express();
  const router = Router();
  router.use((_request, response, next) => {
    response.locals.webIdentity = { id: 'seller', administrator: false };
    next();
  });
  router.use(createSandboxInvoiceSealRouter({ execute } as unknown as SealSandboxInvoice, true));
  app.use('/invoices', router);
  app.use(errorHandler);
  const result = await request(app).post(`/invoices/7100000000000/actions/seal/${endpoint}`).send({}).expect(403);
  expect(result.body.error.code).toBe('SANDBOX_STAMP_FORBIDDEN');
  expect(execute).not.toHaveBeenCalled();
});
