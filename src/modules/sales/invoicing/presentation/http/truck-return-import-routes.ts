import { Router } from 'express';
import { z } from 'zod';
import { ApplicationError } from '../../../../../shared/domain/errors/application-error.js';
import { NotFoundError } from '../../../../../shared/domain/errors/not-found-error.js';
import { sessionRequired } from '../../../../general-data/users/infrastructure/postgres-web-access.js';
import type { WebIdentity } from '../../../../general-data/users/domain/user-directory.js';
import type { GetInvoicePanel } from '../../application/use-cases/get-invoice-panel.js';
import { calculateTruckSettlement } from '../../application/use-cases/calculate-truck-settlement.js';
import { importTruckReturns } from '../../application/use-cases/import-truck-returns.js';
import { previewTruckSettlementPosting } from '../../application/use-cases/preview-truck-settlement-posting.js';
import type { TruckSettlementReferences } from '../../domain/truck-settlement.js';
import type { TruckPostingSource } from '../../domain/truck-settlement-posting.js';
import type { PostgresTruckSettlementConfirmation } from '../../infrastructure/datasources/postgres-truck-settlement-confirmation.js';

const id = z.coerce.number().int().positive();
const content = z.string().max(60_000);
const file = z.strictObject({ content });
const calculation = file.extend({ undeliveredBranchIds: z.array(z.number().int().positive()).max(10_000) });
const confirmation = calculation.extend({
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  requestKey: z.uuid(),
  confirmed: z.literal(true),
});

function settlementActor(user: WebIdentity) {
  const { captureFrom, captureUntil } = user.access;
  return { id: user.id, legacyId: user.legacyId ?? 0, captureFrom, captureUntil };
}

export function createTruckReturnImportRouter(
  invoices: Pick<GetInvoicePanel, 'execute'>,
  authorize: (user: WebIdentity) => Promise<void>,
  productCodes: Parameters<typeof importTruckReturns>[1],
  references: TruckSettlementReferences,
  postingSource: (invoiceId: number) => Promise<TruckPostingSource | null>,
  posting: Pick<PostgresTruckSettlementConfirmation, 'preview' | 'confirm'>,
): Router {
  const router = Router();
  async function requireAccess(user: WebIdentity | undefined) {
    if (!user) throw sessionRequired();
    await authorize(user);
    return user;
  }

  async function calculate(invoiceId: number, input: z.infer<typeof calculation>) {
    const { data: panel } = await invoices.execute(invoiceId, 'truck-settlement');
    if (!panel.truckSettlement) {
      throw new ApplicationError('La liquidación requiere una factura histórica de México.', 'TRUCK_RETURN_INVOICE_UNSUPPORTED', 422);
    }
    if (!panel.truckSettlement.active) {
      throw new ApplicationError('El documento está cancelado.', 'TRUCK_SETTLEMENT_CANCELED', 422);
    }
    const imported = await importTruckReturns(input.content, productCodes);
    return calculateTruckSettlement(panel.truckSettlement, imported, input.undeliveredBranchIds, references);
  }

  async function postingPreview(invoiceId: number, input: z.infer<typeof calculation>) {
    const result = await calculate(invoiceId, input);
    const source = await postingSource(invoiceId);
    if (!source) throw new NotFoundError('Factura');
    return { source, preview: previewTruckSettlementPosting(result, source) };
  }

  router.post('/:invoiceId/summaries/truck-settlement/returns/preview', async (request, response) => {
    await requireAccess(response.locals.webIdentity as WebIdentity | undefined);
    const { content } = file.parse(request.body);
    const { data: panel } = await invoices.execute(id.parse(request.params.invoiceId), 'truck-settlement');
    if (panel.source !== 'mysql' || Number(panel.items[0]?.companyId) !== 1) {
      throw new ApplicationError('La importación requiere una factura histórica de México.', 'TRUCK_RETURN_INVOICE_UNSUPPORTED', 422);
    }
    response.json({ data: await importTruckReturns(content, productCodes) });
  });
  router.post('/:invoiceId/summaries/truck-settlement/calculate', async (request, response) => {
    await requireAccess(response.locals.webIdentity as WebIdentity | undefined);
    response.json({ data: await calculate(id.parse(request.params.invoiceId), calculation.parse(request.body)) });
  });
  router.post('/:invoiceId/summaries/truck-settlement/posting/preview', async (request, response) => {
    const user = await requireAccess(response.locals.webIdentity as WebIdentity | undefined);
    const invoiceId = id.parse(request.params.invoiceId);
    const input = calculation.parse(request.body);
    response.json({ data: await posting.preview(invoiceId, settlementActor(user), () => postingPreview(invoiceId, input)) });
  });
  router.post('/:invoiceId/summaries/truck-settlement/posting', async (request, response) => {
    const user = await requireAccess(response.locals.webIdentity as WebIdentity | undefined);
    const invoiceId = id.parse(request.params.invoiceId);
    const input = confirmation.parse(request.body);
    response.json({ data: await posting.confirm(invoiceId, settlementActor(user), input, () => postingPreview(invoiceId, input)) });
  });
  return router;
}
