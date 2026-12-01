import { PGlite } from '@electric-sql/pglite';
import { expect, it, vi } from 'vitest';
import { Supplier } from '../src/modules/accounts-payable/suppliers/domain/entities/supplier.js';
import { blankSupplierCatalog, newSupplier } from '../src/modules/accounts-payable/suppliers/domain/entities/supplier-catalog.js';
import { LegacyMysqlSupplierPanelsDataSource } from '../src/modules/accounts-payable/suppliers/infrastructure/datasources/legacy-mysql-supplier-panels-data-source.js';
import { LegacyMysqlSuppliersDataSource } from '../src/modules/accounts-payable/suppliers/infrastructure/datasources/legacy-mysql-suppliers-data-source.js';
import { SupplierPanelsWithPurchaseReceptionsDataSource } from '../src/modules/accounts-payable/suppliers/infrastructure/datasources/supplier-panels-with-purchase-receptions-data-source.js';
import { SuppliersWithPurchaseReceptionsDataSource } from '../src/modules/accounts-payable/suppliers/infrastructure/datasources/suppliers-with-purchase-receptions-data-source.js';
import { ClientMovement } from '../src/modules/accounts-receivable/clients/domain/entities/client-movement.js';
import {
  ClientBalanceWithSalesRemissionsDataSource, ClientMovementsWithSalesRemissionsDataSource, salesRemissionCustomerTotals,
} from '../src/modules/accounts-receivable/clients/infrastructure/datasources/client-ledger-with-sales-remissions-data-source.js';
import { salesRemissionsOutstanding } from '../src/modules/accounts-receivable/clients/infrastructure/datasources/customer-collections-reads.js';
import { LegacyMysqlClientBalanceDataSource } from '../src/modules/accounts-receivable/clients/infrastructure/datasources/legacy-mysql-client-balance-data-source.js';
import { LegacyMysqlClientMovementsDataSource } from '../src/modules/accounts-receivable/clients/infrastructure/datasources/legacy-mysql-client-movements-data-source.js';
import type { TruckSettlementReceipt } from '../src/modules/sales/invoicing/domain/truck-settlement-receipt.js';
import type { PostgresClient } from '../src/shared/infrastructure/database/postgres-pool.js';

const fixture = vi.hoisted(() => ({ mysql: vi.fn(), connect: vi.fn() }));
vi.mock('../src/shared/infrastructure/database/legacy-mysql-pool.js', () => ({ legacyMysqlPool: { execute: fixture.mysql } }));
vi.mock('../src/shared/infrastructure/database/postgres-pool.js', async (original) => ({
  ...await original<object>(), postgresConfigured: () => true, connectPostgres: fixture.connect,
}));

it('projects signed settlement effects into both ledgers and their catalog totals', async () => {
  const postgres = new PGlite();
  const connection: PostgresClient = {
    query<T extends object>(sql: string, values?: unknown[]) { return postgres.query<T>(sql, values); },
    release() {},
  };
  fixture.connect.mockResolvedValue(connection);
  const client = { id: 17, code: 'C17', name: 'Cliente QA', currentBalance: 120 };
  const supplier = { id: 22, code: 'P22', name: 'Proveedor QA', currentBalance: 70 };
  const receipt: TruckSettlementReceipt = {
    invoiceId: 42, number: 'FA001', date: '2025-12-18', userId: 9,
    origin: { issuedAt: '2025-12-12', dueAt: '2025-12-30', orderNumber: 'P100' },
    documents: [],
    credits: [{ id: 8000000000000, movement: 'CA', amount: -20.25 }, { id: 8000000000001, movement: 'CB', amount: -5 }],
    commissions: [
      { id: 8000000000002, supplierId: supplier.id, code: supplier.code, role: 'driver', movement: 'CC', amount: -50 },
      { id: 8000000000003, supplierId: 23, code: 'P23', role: 'helper', movement: 'AI', amount: 20 },
    ],
  };
  try {
    await postgres.exec(`CREATE SCHEMA tuvansa;
      CREATE TABLE tuvansa.truck_settlements (invoice_id bigint, customer_id bigint, result jsonb)`);
    await postgres.query('INSERT INTO tuvansa.truck_settlements VALUES ($1,$2,$3::jsonb)', [receipt.invoiceId, client.id, receipt]);
    const adjustedSummary = { totalBalance: 94.75, overdueBalance: 94.75, notDueBalance: 0,
      documentCount: 1, overdueDocumentCount: 1, notDueDocumentCount: 0 };
    fixture.mysql.mockResolvedValueOnce([[client]]).mockResolvedValueOnce([[adjustedSummary]])
      .mockResolvedValueOnce([[{ id: 42, documentNumber: receipt.number, balance: 94.75, amount: 120 }]])
      .mockResolvedValueOnce([[{ total: 1 }]]);
    const balance = new ClientBalanceWithSalesRemissionsDataSource(new LegacyMysqlClientBalanceDataSource());
    const open = await balance.searchByClient({ clientId: client.id, limit: 1, offset: 0 });
    expect(open).toMatchObject({ client: { currentBalance: 94.75 }, summary: adjustedSummary, total: 1 });
    expect(open?.items[0]?.toPrimitives()).toMatchObject({ id: 42, amountInBaseCurrency: 94.75, amount: 120 });
    expect(fixture.mysql.mock.calls[1]?.[0]).toContain('CAST(? AS UNSIGNED) AS id');
    expect(fixture.mysql.mock.calls[1]?.[0]).toContain('d.DCANT + COALESCE(adjustments.amount, 0)');
    expect(fixture.mysql.mock.calls[3]?.[0]).toContain('adjustments.id IS NULL OR (d.DCANT + COALESCE(adjustments.amount, 0)) <> 0');
    expect(fixture.mysql.mock.calls[1]?.[1]).toEqual([42, -25.25, client.id]);
    expect(fixture.mysql.mock.calls[2]?.[1]).toEqual([42, -25.25, client.id, 1, 0]);
    expect(fixture.mysql.mock.calls[3]?.[1]).toEqual([42, -25.25, client.id]);

    const legacy = new LegacyMysqlClientMovementsDataSource();
    const original = ClientMovement.create({
      id: 81, date: receipt.origin.issuedAt, movementType: { code: 'FA', description: 'Remisión' },
      amount: 120, runningBalance: 120, paymentReference: '', exchangeRate: 1, policy: '', receiptNumber: 0, userId: 9,
      document: { id: 42, number: receipt.number, date: receipt.origin.issuedAt, dueDate: receipt.origin.dueAt,
        reference: receipt.origin.orderNumber, amount: 120, currencyId: 1, isCanceled: false },
    });
    vi.spyOn(legacy, 'searchByClient').mockImplementation(async ({ dateFrom }) => ({
      client, items: dateFrom ? [] : [original],
      summary: { openingBalance: dateFrom ? 120 : 0, charges: dateFrom ? 0 : 120, credits: 0,
        netMovement: dateFrom ? 0 : 120, closingBalance: 120, movementCount: dateFrom ? 0 : 1 },
    }));
    vi.spyOn(legacy, 'documentBalances').mockImplementation(async () => new Map([[42, { amount: 120, currencyId: 1 }]]));
    vi.spyOn(legacy, 'balanceThroughDates').mockResolvedValue(new Map([[receipt.date, 120]]));
    const movements = new ClientMovementsWithSalesRemissionsDataSource(legacy);
    const ledger = await movements.searchByClient({ clientId: client.id, limit: 5, offset: 0 });
    expect(ledger).toMatchObject({ client: { currentBalance: 94.75 }, summary: { charges: 120, credits: 25.25, closingBalance: 94.75 } });
    expect(ledger?.items.map((entry) => entry.toPrimitives())).toMatchObject([
      { amount: 120, document: { amount: 94.75 } },
      { amount: -20.25, runningBalance: 99.75, movementType: { code: 'CA' }, paymentReference: 'A', document: { amount: 94.75 } },
      { amount: -5, runningBalance: 94.75, movementType: { code: 'CB' }, paymentReference: 'B', document: { amount: 94.75 } },
    ]);
    const dated = await movements.searchByClient({ clientId: client.id, dateFrom: '2025-12-19', limit: 1, offset: 0 });
    expect(dated).toMatchObject({ summary: { openingBalance: 94.75, closingBalance: 94.75, movementCount: 0 }, items: [] });
    expect((await salesRemissionCustomerTotals([client.id])).get(client.id)?.balance).toBe(-25.25);
    await postgres.exec(`CREATE TABLE tuvansa.sales_remissions (
      company_id integer, customer_id bigint, charge numeric, id bigint
    )`);
    expect(await salesRemissionsOutstanding(connection, 1, client.id)).toBe(-25.25);
    expect(await salesRemissionsOutstanding(connection, 2, client.id)).toBe(0);

    vi.spyOn(LegacyMysqlSupplierPanelsDataSource.prototype, 'findPanel').mockResolvedValue({ supplier, items: [] });
    const legacySuppliers = new LegacyMysqlSuppliersDataSource();
    const source = newSupplier(supplier.id, { ...blankSupplierCatalog('2001001'), code: supplier.code, name: supplier.name }, receipt.date);
    vi.spyOn(legacySuppliers, 'findById').mockResolvedValue(Supplier.create({
      ...source, totals: { ...source.totals, currentBalance: supplier.currentBalance },
    }));
    const supplierDetail = new SuppliersWithPurchaseReceptionsDataSource(legacySuppliers);
    const supplierPanels = new SupplierPanelsWithPurchaseReceptionsDataSource();
    expect((await supplierDetail.findById(supplier.id))?.toPrimitives().totals.currentBalance).toBe(20);
    const payable = await supplierPanels.findPanel(supplier.id, 'balance');
    expect(payable).toMatchObject({ supplier: { currentBalance: 20 }, summary: { amount: -50, originalAmount: -50 } });
    expect(payable?.items).toMatchObject([{ document: receipt.number, amount: -50, canPay: false, dueDate: receipt.date }]);
    expect(payable?.items[0]).not.toHaveProperty('receiptId');
    const payableLedger = await supplierPanels.findPanel(supplier.id, 'movements');
    expect(payableLedger?.items).toMatchObject([{ amount: -50, document: receipt.number, movementType: 'CC', userId: 9 }]);
  } finally {
    vi.restoreAllMocks();
    await postgres.close();
  }
}, 15_000);
