import { createHash, randomUUID } from 'node:crypto';
import { ConflictError } from '../../../../../shared/domain/errors/conflict-error.js';
import { NotFoundError } from '../../../../../shared/domain/errors/not-found-error.js';
import { postgresConfigured, type PostgresClient } from '../../../../../shared/infrastructure/database/postgres-pool.js';
import { lockWarehouseStock } from '../../../orders/infrastructure/datasources/sales-order-inventory-stock.js';
import { recordTruckReturnInventory } from '../../../../inventories/movements/infrastructure/datasources/postgres-inventory-adjustments.js';
import {
  createTruckSettlementSupplier, findTruckSettlementSupplier, lockSupplierCatalogWrites,
} from '../../../../accounts-payable/suppliers/infrastructure/datasources/postgres-supplier-catalog-data-source.js';
import { planTruckSettlementAccounting, type TruckSettlementAccountingPlan } from '../../application/use-cases/plan-truck-settlement-accounting.js';
import type { TruckSettlementPostingPreview, TruckPostingSource } from '../../domain/truck-settlement-posting.js';
import type { TruckSettlementReceipt } from '../../domain/truck-settlement-receipt.js';
import { invoiceTransfersOn, readInvoiceTransfers } from './invoice-transfer-reads.js';
import { historicalSalesRemissionCancellationsOn } from './sales-remission-cancellation-reads.js';
import { readHistoricalSalesRemissionCancellations } from './historical-sales-remission-cancellation-reads.js';
import { readTruckSettlementAccountingSource, readTruckSettlementCustomer } from './mysql-truck-settlement-accounting-source.js';
import { allocateTruckSettlementEntryIds, PostgresTruckSettlements, readTruckSettlements } from './postgres-truck-settlements.js';

export interface TruckSettlementActor {
  id: string;
  legacyId: number;
  captureFrom: string | null;
  captureUntil: string | null;
}

export type TruckSettlementRequest = {
  content: string;
  undeliveredBranchIds: number[];
  revision: string;
  requestKey: string;
};

type LoadPosting = () => Promise<{ source: TruckPostingSource; preview: TruckSettlementPostingPreview }>;
type Prepared = {
  preview: TruckSettlementPostingPreview;
  confirmation: { date: string; revision: string | null; reason: string | null };
  plan: TruckSettlementAccountingPlan | null;
};

const mexicoDate = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'America/Mexico_City' });
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const stale = () => new ConflictError('Cambió el folio o su configuración. Revisa otra vez la liquidación.', 'TRUCK_SETTLEMENT_STALE');

export class PostgresTruckSettlementConfirmation {
  constructor(
    private readonly store = new PostgresTruckSettlements(),
    private readonly accounting = readTruckSettlementAccountingSource,
    private readonly customer = readTruckSettlementCustomer,
    private readonly configured = postgresConfigured,
    private readonly today = () => mexicoDate.format(),
    private readonly findSupplier = findTruckSettlementSupplier,
  ) {}

  private async prepare(invoiceId: number, actor: TruckSettlementActor, load: LoadPosting, client?: PostgresClient): Promise<Prepared> {
    const loaded = await load();
    const { source } = loaded;
    let { preview } = loaded;
    const date = this.today();
    const stop = (reason: string) => ({ preview, confirmation: { date, revision: null, reason }, plan: null });
    if ((actor.captureFrom && date < actor.captureFrom) || (actor.captureUntil && date > actor.captureUntil)) {
      return stop('La fecha está fuera del periodo de capturas del usuario.');
    }
    const filter = { invoiceIds: [invoiceId] };
    if (this.configured() && !client) {
      const [settled, transfers, canceled] = await Promise.all([
        readTruckSettlements(filter), readInvoiceTransfers(filter), readHistoricalSalesRemissionCancellations(filter),
      ]);
      if (settled.length) return stop('El documento ya ha sido liquidado.');
      if (transfers.length || canceled.length) return stop('El documento está traspasado o cancelado en el ERP web.');
    } else if (client) {
      const transfers = await invoiceTransfersOn(client, filter);
      const canceled = await historicalSalesRemissionCancellationsOn(client, filter);
      if (transfers.length || canceled.length) return stop('El documento está traspasado o cancelado en el ERP web.');
    }
    const codes = [...new Set(preview.documents.flatMap(({ lines }) => lines.map(({ code }) => code)))];
    const accounting = await this.accounting(invoiceId, source, codes);
    if (!accounting) return stop('El folio de origen cambió.');
    const suppliers = { ...accounting.suppliers };
    const payees = await Promise.all(preview.payees.map(async payee => ({
      payee, resolved: await this.findSupplier(payee.code, suppliers[payee.role], client),
    })));
    preview = {
      ...preview, payees: payees.map(({ payee, resolved }) => ({
        ...payee, exists: resolved.id > 0 || resolved.blocked,
      })),
    };
    const unavailable = payees.find(({ resolved }) => resolved.blocked);
    if (unavailable) return stop(`El proveedor ${unavailable.payee.code} no está disponible. Revisa su registro en el catálogo.`);
    for (const { payee, resolved } of payees) suppliers[payee.role] = resolved.id;
    const { plan, reason } = planTruckSettlementAccounting(preview, { ...accounting, suppliers });
    if (!plan) return stop(reason);
    if (!this.configured()) return stop('Configura PostgreSQL para registrar la liquidación.');
    return { preview, plan, confirmation: { date, revision: hash([date, plan]), reason: null } };
  }

  async preview(invoiceId: number, actor: TruckSettlementActor, load: LoadPosting) {
    const { preview, confirmation } = await this.prepare(invoiceId, actor, load);
    return { ...preview, confirmation };
  }

  async confirm(invoiceId: number, actor: TruckSettlementActor, input: TruckSettlementRequest, load: LoadPosting) {
    const customerId = await this.customer(invoiceId);
    if (customerId === null) throw new NotFoundError('Factura');
    const fingerprint = hash([invoiceId, actor.id, input.content, [...input.undeliveredBranchIds].sort((a, b) => a - b), input.revision]);
    return this.store.confirm({ invoiceId, customerId, actorId: actor.id, requestKey: input.requestKey, fingerprint }, async client => {
      await lockSupplierCatalogWrites(client);
      const { plan, confirmation } = await this.prepare(invoiceId, actor, load, client);
      if (!plan || confirmation.revision !== input.revision || plan.origin.customerId !== customerId) throw stale();
      return recordPosting(client, actor, plan, confirmation.date, fingerprint);
    });
  }
}

async function recordPosting(client: PostgresClient, actor: TruckSettlementActor, plan: TruckSettlementAccountingPlan,
  date: string, fingerprint: string): Promise<TruckSettlementReceipt> {
  const { origin, documentType } = plan;
  const warehouses = [...new Set(plan.documents.map(({ warehouse }) => warehouse))].sort();
  for (const warehouse of warehouses) {
    const products = plan.documents.filter((doc) => doc.warehouse === warehouse)
      .flatMap((doc) => doc.lines.map(({ product }) => product.id));
    await lockWarehouseStock(client, warehouse, products);
  }
  const documents: TruckSettlementReceipt['documents'] = [];
  for (const doc of plan.documents) {
    const inventory = await recordTruckReturnInventory(client, doc.number, {
      date, reference: origin.number, reference2: '', warehouse: doc.warehouse,
      supplierCode: '', customerCode: origin.customerCode, customerName: origin.customerName,
      type: documentType, status: 0, company: 1, userId: actor.legacyId, inventoryFlag: 1, billingFlag: 1,
    }, doc.lines.map(({ product, quantity, price }) => ({
      productId: product.id, productCode: product.code, description: product.description,
      quantity, unit: product.unit, cost: product.cost, price, invoicedQuantity: -quantity,
      pieces: 0, piecesText: '', warehouse: doc.warehouse, type: documentType, lotId: 0, userId: actor.legacyId,
    })), randomUUID(), fingerprint);
    documents.push({ id: inventory.header.id, number: doc.number, type: doc.type, warehouse: doc.warehouse, total: doc.total });
  }
  const amounts = plan.documents.filter(({ credit }) => credit !== 0);
  const ids = await allocateTruckSettlementEntryIds(client, amounts.length + plan.commissions.length);
  const credits = amounts.map(({ movement, credit }, index) => ({ id: ids[index]!, movement, amount: credit }));
  const commissions: TruckSettlementReceipt['commissions'] = [];
  for (const [index, { supplierId, code, role, movement, amount }] of plan.commissions.entries()) {
    const supplier = supplierId || await createTruckSettlementSupplier(client, code);
    commissions.push({
      id: ids[amounts.length + index]!, supplierId: supplier, code, role, movement, amount,
      ...(supplierId ? {} : { createdSupplier: true }),
    });
  }
  return { invoiceId: origin.invoiceId, number: origin.number, date, userId: actor.legacyId,
    origin: { issuedAt: origin.issuedAt, dueAt: origin.dueAt, orderNumber: origin.orderNumber }, documents, credits, commissions };
}
