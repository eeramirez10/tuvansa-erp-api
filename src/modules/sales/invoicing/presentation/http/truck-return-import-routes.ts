import { Router } from 'express';
import { z } from 'zod';
import { ApplicationError } from '../../../../../shared/domain/errors/application-error.js';
import { sessionRequired } from '../../../../general-data/users/infrastructure/postgres-web-access.js';
import type { WebIdentity } from '../../../../general-data/users/domain/user-directory.js';
import type { GetInvoicePanel } from '../../application/use-cases/get-invoice-panel.js';
import { calculateTruckSettlement } from '../../application/use-cases/calculate-truck-settlement.js';
import { importTruckReturns } from '../../application/use-cases/import-truck-returns.js';
import type { TruckSettlementReferences } from '../../domain/truck-settlement.js';

const id = z.coerce.number().int().positive();
const content = z.string().max(60_000);
const file = z.strictObject({ content });
const calculation = file.extend({ undeliveredBranchIds: z.array(z.number().int().positive()).max(10_000) });

export function createTruckReturnImportRouter(
  invoices: Pick<GetInvoicePanel, 'execute'>,
  authorize: (user: WebIdentity) => Promise<void>,
  productCodes: Parameters<typeof importTruckReturns>[1],
  references: TruckSettlementReferences,
): Router {
  const router = Router();
  router.post('/:invoiceId/summaries/truck-settlement/returns/preview', async (request, response) => {
    const user = response.locals.webIdentity as WebIdentity | undefined;
    if (!user) throw sessionRequired();
    await authorize(user);
    const { content } = file.parse(request.body);
    const { data: panel } = await invoices.execute(id.parse(request.params.invoiceId), 'truck-settlement');
    if (panel.source !== 'mysql' || Number(panel.items[0]?.companyId) !== 1) {
      throw new ApplicationError('La importación requiere una factura histórica de México.', 'TRUCK_RETURN_INVOICE_UNSUPPORTED', 422);
    }
    response.json({ data: await importTruckReturns(content, productCodes) });
  });
  router.post('/:invoiceId/summaries/truck-settlement/calculate', async (request, response) => {
    const user = response.locals.webIdentity as WebIdentity | undefined;
    if (!user) throw sessionRequired();
    await authorize(user);
    const input = calculation.parse(request.body);
    const { data: panel } = await invoices.execute(id.parse(request.params.invoiceId), 'truck-settlement');
    if (!panel.truckSettlement) {
      throw new ApplicationError('La liquidación requiere una factura histórica de México.', 'TRUCK_RETURN_INVOICE_UNSUPPORTED', 422);
    }
    if (!panel.truckSettlement.active) {
      throw new ApplicationError('El documento está cancelado.', 'TRUCK_SETTLEMENT_CANCELED', 422);
    }
    const imported = await importTruckReturns(input.content, productCodes);
    response.json({ data: await calculateTruckSettlement(panel.truckSettlement, imported, input.undeliveredBranchIds, references) });
  });
  return router;
}
