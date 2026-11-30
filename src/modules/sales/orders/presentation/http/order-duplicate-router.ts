import { Router } from 'express';
import { z } from 'zod';
import { documentBranchQuery, requireDocumentBranch } from '../../../../companies/presentation/http/document-branch-access.js';
import type { OrderDuplicateDataSource } from '../../domain/datasources/order-duplicate-data-source.js';
import type { PilotCaptureAccess } from './order-capture-router.js';
import { toOrderResponse } from '../../application/dtos/order-response.js';

export function createOrderDuplicateRouter(source: OrderDuplicateDataSource, requirePilotCapture?: PilotCaptureAccess): Router {
  const router = Router();
  const path = '/:orderId/actions/duplicate';
  const id = z.coerce.number().int().positive();
  const confirmation = z.strictObject({
    requestKey: z.uuid().transform(value => value.toLowerCase()),
    revision: z.string().regex(/^[a-f0-9]{64}$/), orderedAt: z.iso.date(),
  });
  router.get(path, async (req, res) => {
    const companyId = requireDocumentBranch(documentBranchQuery.parse(req.query).companyId, res);
    if (companyId === 1) await requirePilotCapture?.(res);
    res.json({ data: await source.previewDuplicate(id.parse(req.params.orderId), companyId) });
  });
  router.post(path, async (req, res) => {
    const companyId = requireDocumentBranch(documentBranchQuery.parse(req.query).companyId, res);
    const actor = companyId === 1 ? await requirePilotCapture?.(res) : undefined;
    const order = await source.duplicate(id.parse(req.params.orderId), companyId, {
      ...confirmation.parse(req.body), ...(actor && { actor }),
    });
    res.status(201).json({ data: toOrderResponse(order) });
  });
  return router;
}
