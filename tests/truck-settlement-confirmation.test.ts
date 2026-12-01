import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import { findTruckSettlementSupplier } from '../src/modules/accounts-payable/suppliers/infrastructure/datasources/postgres-supplier-catalog-data-source.js';
import { calculateTruckSettlement } from '../src/modules/sales/invoicing/application/use-cases/calculate-truck-settlement.js';
import { importTruckReturns } from '../src/modules/sales/invoicing/application/use-cases/import-truck-returns.js';
import { previewTruckSettlementPosting } from '../src/modules/sales/invoicing/application/use-cases/preview-truck-settlement-posting.js';
import { roundTruckPesos, truckDeliveryBranches, type TruckSettlementLine } from '../src/modules/sales/invoicing/domain/truck-settlement.js';
import type { TruckSettlementAccountingSource } from '../src/modules/sales/invoicing/domain/truck-settlement-accounting.js';
import type { TruckPostingSource } from '../src/modules/sales/invoicing/domain/truck-settlement-posting.js';
import { PostgresTruckSettlementConfirmation } from '../src/modules/sales/invoicing/infrastructure/datasources/postgres-truck-settlement-confirmation.js';
import { PostgresTruckSettlements } from '../src/modules/sales/invoicing/infrastructure/datasources/postgres-truck-settlements.js';
import type { PostgresConnectionFactory } from '../src/shared/infrastructure/database/postgres-pool.js';

const cases = [
  {
    name: 'reproduce el caso nativo FA25677 con devolución B',
    invoiceId: 346532, number: 'FA25677', file: 'B\r\n01202300,2\r\n', supplierCodes: ['Q1', 'Q2'], legacyIds: [7529, 7530],
    soldQuantity: 2, original: 677.29, listSubtotal: 1168, bonusThreshold: 900, documentTotals: [0, -33.56, 0],
    credits: [['CB', -33.56]], balance: '643.73', stockWarehouse: '01A',
  },
  {
    name: 'registra devoluciones A y C con dos altas automáticas de proveedor',
    invoiceId: 346538, number: 'FA25678', file: 'A\r\n01202300,1\r\nC\r\n01202300,3\r\n',
    supplierCodes: ['Q3', 'Q4'], legacyIds: [0, 0],
    soldQuantity: 4, original: 1354.57, listSubtotal: 3504, bonusThreshold: 2000, documentTotals: [-16.28, 0, -49.84],
    credits: [['CA', -16.28], ['CC', -49.84]], balance: '1288.45', stockWarehouse: '01',
  },
];

it.each(cases)('$name y confirma una sola vez', async (fixture) => {
  const db = new PGlite();
  const connect: PostgresConnectionFactory = async () => ({
    async query<T extends object>(sql: string, values?: unknown[]) {
      if (values) return db.query<T>(sql, values);
      return { rows: ((await db.exec(sql)).at(-1)?.rows ?? []) as T[] };
    },
    release() {},
  });
  const store = new PostgresTruckSettlements(connect, () => true);
  const { invoiceId, number, supplierCodes: [driver, helper], legacyIds: [driverId, helperId] } = fixture;
  const source: TruckPostingSource = {
    number, warehouse: '01', warehouses: ['01'], existingDocuments: [],
    movements: { CA: [{ company: 1, module: 4, effect: -1 }], CB: [{ company: 2, module: 4, effect: -1 }],
      CC: [{ company: 3, module: 4, effect: -1 }] },
    payees: { driver: { code: driver!, exists: Boolean(driverId) }, helper: { code: helper!, exists: Boolean(helperId) },
      secondHelper: { code: '', exists: false } },
  };
  const draft = { content: fixture.file, undeliveredBranchIds: [] };
  const lines: TruckSettlementLine[] = [{
    lineId: 1, code: '01202300', description: 'CODO', branch: 10001, agent: '0',
    quantity: fixture.soldQuantity, price: 291.93357, amount: roundTruckPesos(fixture.soldQuantity * 291.93357),
    returnA: 0, returnB: 0, returnC: 0,
  }];
  const load = async () => {
    const imported = await importTruckReturns(draft.content, async () => new Map([['01202300', '01202300']]));
    const result = await calculateTruckSettlement(
      { lines, branches: truckDeliveryBranches(lines), settled: false, active: true }, imported, draft.undeliveredBranchIds, {
        async returnProducts() { return new Map([['01202300', { description: 'CODO', price: 14.26 }]]); },
        async bonusTiers() { return [{ threshold: fixture.bonusThreshold, bonus: 50 }]; },
      },
    );
    expect(result.subtotal).toBe(fixture.listSubtotal);
    return { source, preview: previewTruckSettlementPosting(result, source) };
  };
  const accounting: TruckSettlementAccountingSource = {
    invoiceId, customerId: 22024, customerCode: 'PCOYMA', customerName: 'CLIENTE QA', number: source.number,
    issuedAt: '2025-12-31', dueAt: null, orderNumber: '', currency: 1, exchangeRate: 1,
    warehouseStock: true, customerExists: true, childType: { code: 'F', vat: 16 },
    products: [{ id: 3248, code: '01202300', description: 'CODO', unit: 'PZ', cost: 194.6284, taxCategory: 0,
      service: false, usesLayers: false }],
    suppliers: { driver: driverId!, helper: helperId!, secondHelper: 0 }, hasPayableDocuments: false,
  };
  const action = new PostgresTruckSettlementConfirmation(store, async () => accounting,
    async () => accounting.customerId, () => true, () => '2026-12-01');
  const actor = { id: 'qa', legacyId: 3, captureFrom: null, captureUntil: null };
  try {
    const preview = await action.preview(invoiceId, actor, load);
    expect(preview.confirmation).toMatchObject({ revision: expect.stringMatching(/^[a-f0-9]{64}$/), reason: null });
    expect(preview.payees.map(({ exists }) => exists)).toEqual(fixture.legacyIds.map(Boolean));
    expect((await db.query("SELECT to_regclass('tuvansa.supplier_catalog') IS NULL AS unchanged")).rows)
      .toEqual([{ unchanged: true }]);
    const input = { ...draft, revision: preview.confirmation.revision!, requestKey: randomUUID() };
    await expect(action.confirm(invoiceId, actor, { ...input, revision: '0'.repeat(64) }, load)).rejects.toMatchObject({
      code: 'TRUCK_SETTLEMENT_STALE',
    });
    const receipt = await action.confirm(invoiceId, actor, input, load);
    expect(receipt.documents.map(({ number, warehouse, total }) => [number, warehouse, total])).toEqual([
      [number + 'A', '01', fixture.documentTotals[0]], [number + 'B', '01A', fixture.documentTotals[1]],
      [number + 'C', '01', fixture.documentTotals[2]],
    ]);
    expect(receipt.credits.map(({ movement, amount }) => [movement, amount])).toEqual(fixture.credits);
    expect((fixture.original + receipt.credits.reduce((sum, credit) => sum + credit.amount, 0)).toFixed(2)).toBe(fixture.balance);
    expect(receipt.commissions.map(({ code, movement, amount }) => [code, movement, amount])).toEqual([
      [driver, 'CC', -50], [helper, 'CC', -20],
    ]);
    await expect(action.confirm(invoiceId, actor, input, async () => { throw new Error('El reintento no relee el cálculo'); }))
      .resolves.toEqual(receipt);
    expect((await db.query('SELECT warehouse,sum(quantity)::float8 AS quantity FROM tuvansa.inventory_adjustment_stock GROUP BY warehouse')).rows)
      .toEqual([{ warehouse: fixture.stockWarehouse, quantity: fixture.soldQuantity }]);
    const catalog = await db.query(`SELECT id::float8,code,supplier->>'name' AS name,
      supplier#>>'{terms,currencyId}' AS currency,supplier#>>'{terms,priceList}' AS list,
      supplier->>'createdAt' AS "createdAt",parameters->>'tolerancePercent' AS tolerance
      FROM tuvansa.supplier_catalog ORDER BY code`);
    const client = await connect();
    for (const [index, commission] of receipt.commissions.entries()) {
      const legacyId = fixture.legacyIds[index]!;
      expect(Boolean(commission.createdSupplier)).toBe(!legacyId);
      await expect(findTruckSettlementSupplier(commission.code.toLowerCase(), legacyId, client))
        .resolves.toEqual({ id: commission.supplierId, blocked: false });
    }
    expect(catalog.rows).toEqual(receipt.commissions.filter(({ createdSupplier }) => createdSupplier).map(({ supplierId, code }) => ({
      id: supplierId, code, name: 'ALTA EN CALCULO', currency: '1', list: '0', createdAt: null, tolerance: '0',
    })));
  } finally {
    await db.close();
  }
});
