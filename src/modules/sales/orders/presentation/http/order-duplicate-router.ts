import { Router } from 'express';
import { z } from 'zod';
import { documentBranchQuery, requireDocumentBranch } from '../../../../companies/presentation/http/document-branch-access.js';
import type { OrderDuplicateDataSource } from '../../domain/datasources/order-duplicate-data-source.js';
import { toOrderResponse } from '../../application/dtos/order-response.js';

export function createOrderDuplicateRouter(source: OrderDuplicateDataSource): Router {
  const router = Router();
  const path = '/:orderId/actions/duplicate';
  const id = z.coerce.number().int().positive();
  const confirmation = z.strictObject({
    requestKey: z.uuid().transform(value => value.toLowerCase()),
    revision: z.string().regex(/^[a-f0-9]{64}$/), orderedAt: z.iso.date(),
  });
  router.get(path, async (req, res) => {
    const companyId = requireDocumentBranch(documentBranchQuery.parse(req.query).companyId, res);
    res.json({ data: await source.previewDuplicate(id.parse(req.params.orderId), companyId) });
  });
  router.post(path, async (req, res) => {
    const companyId = requireDocumentBranch(documentBranchQuery.parse(req.query).companyId, res);
    const order = await source.duplicate(id.parse(req.params.orderId), companyId, confirmation.parse(req.body));
    res.status(201).json({ data: toOrderResponse(order) });
  });
  return router;
}
