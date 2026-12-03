import { Router } from 'express';
import { NotFoundError } from '../../../shared/domain/errors/not-found-error.js';
import { customerScope } from '../../../shared/infrastructure/http/customer-scope.js';
import { env } from '../../../config/env.js';
import { postgresConfigured } from '../../../shared/infrastructure/database/postgres-pool.js';
import { MysqlPostingReversalReferences } from '../../purchasing/purchase-receptions/infrastructure/datasources/mysql-posting-reversal-references.js';
import { CancelSalesRemission } from './application/use-cases/cancel-sales-remission.js';
import { ConvertSalesTicket } from './application/use-cases/convert-sales-ticket.js';
import { CreateInvoiceFromOrder } from './application/use-cases/create-invoice-from-order.js';
import { EditInvoicePieces } from './application/use-cases/edit-invoice-pieces.js';
import { GetFirstInvoice } from './application/use-cases/get-first-invoice.js';
import { GetInvoice } from './application/use-cases/get-invoice.js';
import { GetInvoiceByNumber } from './application/use-cases/get-invoice-by-number.js';
import { GetInvoicePanel } from './application/use-cases/get-invoice-panel.js';
import { NavigateInvoice } from './application/use-cases/navigate-invoice.js';
import { SearchInvoices } from './application/use-cases/search-invoices.js';
import { SealSandboxInvoice } from './application/use-cases/seal-sandbox-invoice.js';
import { SimulateSalesStamping } from './application/use-cases/simulate-sales-stamping.js';
import { InvoicePanelsWithSalesRemissionsDataSource } from './infrastructure/datasources/invoice-panels-with-sales-remissions-data-source.js';
import { InvoicesWithSalesRemissionsDataSource, readSalesRemissionInvoice } from './infrastructure/datasources/invoices-with-sales-remissions-data-source.js';
import { LegacyMysqlInvoicePanelsDataSource } from './infrastructure/datasources/legacy-mysql-invoice-panels-data-source.js';
import { LegacyMysqlInvoicesDataSource } from './infrastructure/datasources/legacy-mysql-invoices-data-source.js';
import { MysqlHistoricalSalesRemissionCancellationSource } from './infrastructure/datasources/mysql-historical-sales-remission-cancellation-source.js';
import { MysqlInvoiceFromOrderReferences } from './infrastructure/datasources/mysql-invoice-from-order-references.js';
import { mexicoSalesTicketConversionSettings } from './infrastructure/datasources/mysql-sales-ticket-conversion-references.js';
import { isLocalSalesRemissionId, PostgresSalesRemissions } from './infrastructure/datasources/postgres-sales-remissions.js';
import { PostgresInvoicePieces } from './infrastructure/datasources/postgres-invoice-pieces.js';
import { PostgresSalesRemissionCancellations } from './infrastructure/datasources/postgres-sales-remission-cancellations.js';
import { PostgresSalesStampingSimulations } from './infrastructure/datasources/postgres-sales-stamping-simulations.js';
import { PostgresInvoiceSandboxStamps } from './infrastructure/datasources/postgres-invoice-sandbox-stamps.js';
import { facturamaInvoiceDraft, invoiceSandboxDraft } from './infrastructure/datasources/facturama-invoice-draft.js';
import { FacturamaSandbox, FacturamaSandboxError } from './infrastructure/services/facturama-sandbox.js';
import { FacturaDigitalSandbox } from './infrastructure/services/factura-digital-sandbox.js';
import type { InvoiceProps } from './domain/entities/invoice.js';
import { PostgresSalesTicketConversions } from './infrastructure/datasources/postgres-sales-ticket-conversions.js';
import { InvoicePanelsRepositoryImpl } from './infrastructure/repositories/invoice-panels-repository-impl.js';
import { InvoicesRepositoryImpl } from './infrastructure/repositories/invoices-repository-impl.js';
import { InvoicesController } from './presentation/http/invoices-controller.js';
import { createInvoicesRouter } from './presentation/http/invoices-routes.js';
import { createSandboxInvoiceSealRouter } from './presentation/http/sandbox-invoice-seal-routes.js';
import { createInvoiceTransferRouter } from './presentation/http/invoice-transfer-routes.js';
import { createTruckReturnImportRouter } from './presentation/http/truck-return-import-routes.js';
import { resolveTruckReturnProducts } from './infrastructure/datasources/mysql-truck-return-products.js';
import { mysqlTruckSettlementReferences } from './infrastructure/datasources/mysql-truck-settlement-references.js';
import { readTruckSettlementPostingSource } from './infrastructure/datasources/mysql-truck-settlement-posting-source.js';
import { PostgresTruckSettlementConfirmation } from './infrastructure/datasources/postgres-truck-settlement-confirmation.js';
import { webAccess } from '../../general-data/users/users-module.js';
import { PostgresInvoiceTransfers } from './infrastructure/datasources/postgres-invoice-transfers.js';

export const createInvoicingModule = (): Router => {
  const pieces = new PostgresInvoicePieces();
  const conversion = new ConvertSalesTicket(new PostgresSalesTicketConversions(), mexicoSalesTicketConversionSettings);
  const repository = new InvoicesRepositoryImpl(new InvoicesWithSalesRemissionsDataSource(new LegacyMysqlInvoicesDataSource()), pieces);
  const findLocal = async (id: number) => isLocalSalesRemissionId(id) ? (await readSalesRemissionInvoice(id))?.invoice ?? null : null;
  const stamping = new SimulateSalesStamping(
    new PostgresSalesStampingSimulations(),
    findLocal,
    () => env.NODE_ENV !== 'production' && postgresConfigured(),
  );
  const production = env.NODE_ENV === 'production';
  const pilotFolio = env.FACTURAMA_SANDBOX_PRODUCTION_FOLIO;
  const sandboxAvailable = production ? env.MEXICO_WEB_SALES_TEST_FLOW : env.ERP_HISTORY_SOURCE === 'postgres';
  const provider = sandboxAvailable && env.FACTURAMA_SANDBOX_INVOICES &&
    env.FACTURAMA_SANDBOX_USER && env.FACTURAMA_SANDBOX_PASSWORD
    ? new FacturamaSandbox(env.FACTURAMA_SANDBOX_USER, env.FACTURAMA_SANDBOX_PASSWORD) : undefined;
  const facturaDigital = sandboxAvailable && env.FACTURA_DIGITAL_ENVIRONMENT === 'sandbox' && env.FACTURA_DIGITAL_SANDBOX_INVOICES
    ? new FacturaDigitalSandbox(env.FACTURA_DIGITAL_SANDBOX_API_KEY, env.FACTURA_DIGITAL_SANDBOX_ISSUER_RFC) : undefined;
  const digitalFor = (invoice: InvoiceProps) => Boolean(facturaDigital)
    && (!production || (invoice.movementType === 'FQ' && invoice.number === env.FACTURA_DIGITAL_SANDBOX_PILOT_FOLIO));
  const sandbox = sandboxAvailable ? new SealSandboxInvoice(findLocal,
    invoice => digitalFor(invoice) ? invoiceSandboxDraft(invoice, 'factura-digital', {
      taxId: env.FACTURA_DIGITAL_SANDBOX_ISSUER_RFC,
      fiscalRegime: env.FACTURA_DIGITAL_SANDBOX_ISSUER_REGIME,
      postalCode: env.FACTURA_DIGITAL_SANDBOX_EXPEDITION_POSTAL_CODE,
    }) : facturamaInvoiceDraft(invoice), new PostgresInvoiceSandboxStamps(),
    async payload => {
      if (payload && typeof payload === 'object' && 'provider' in payload && payload.provider === 'factura-digital') {
        return facturaDigital ? facturaDigital.issue(payload)
          : { state: 'uncertain', reason: 'El timbrado con Factura Digital Sandbox está deshabilitado.' };
      }
      try {
        if (!provider) return { state: 'uncertain', reason: 'El servicio de timbrado en sandbox está deshabilitado.' };
        const result = await provider.issue(payload);
        return result.status === 'active' ? result : {
          state: 'rejected', reason: 'El folio recuperado existe en Facturama y su estado no es vigente.',
        };
      } catch (error) {
        if (error instanceof FacturamaSandboxError && error.httpStatus === 400 && !error.uncertain) {
          return { state: 'rejected', reason: error.rejectionReason ?? 'Facturama rechazó los datos del comprobante. Revisa la factura en el sandbox.' };
        }
        return { state: 'uncertain', reason: 'Facturama no confirmó el resultado. Al reintentar se buscará primero el folio guardado.' };
      }
    }, invoice => digitalFor(invoice) || (Boolean(provider) && (!production || (invoice.number === pilotFolio && invoice.movementType === 'FQ'))),
    invoice => !production || invoice.movementType === 'FQ',
    invoice => digitalFor(invoice) ? 'factura-digital' : 'facturama') : undefined;
  const panels = new InvoicePanelsWithSalesRemissionsDataSource(new LegacyMysqlInvoicePanelsDataSource(), stamping, pieces, conversion, sandbox);
  const panelsRepository = new InvoicePanelsRepositoryImpl(panels);
  const getPanel = new GetInvoicePanel(panelsRepository);
  const controller = new InvoicesController(
    new GetInvoice(repository),
    new GetInvoiceByNumber(repository),
    new GetFirstInvoice(repository),
    new SearchInvoices(repository),
    new NavigateInvoice(repository),
    getPanel,
    new CreateInvoiceFromOrder(new PostgresSalesRemissions(), new MysqlInvoiceFromOrderReferences()),
    stamping,
    new CancelSalesRemission(new PostgresSalesRemissionCancellations(undefined, undefined, undefined,
      new MysqlHistoricalSalesRemissionCancellationSource()), new MysqlPostingReversalReferences()),
    new EditInvoicePieces(pieces, (id) => panels.readPieceLines(id)),
    conversion,
  );
  const router = Router();
  router.use(async (request, _response, next) => {
    if (customerScope.getStore()) {
      const id = Number(decodeURIComponent(request.path).split('/')[1]);
      if (Number.isSafeInteger(id) && id > 0 && !(await repository.findById(id))) throw new NotFoundError('Factura');
    }
    next();
  });
  router.use(createInvoiceTransferRouter(new PostgresInvoiceTransfers(), token => webAccess.invoiceTransferActor(token)));
  router.use(createSandboxInvoiceSealRouter(sandbox, production));
  router.use(createTruckReturnImportRouter(
    getPanel, user => webAccess.requireTruckSettlement(user), resolveTruckReturnProducts, mysqlTruckSettlementReferences,
    readTruckSettlementPostingSource, new PostgresTruckSettlementConfirmation(),
  ));
  return router.use(createInvoicesRouter(controller));
};
