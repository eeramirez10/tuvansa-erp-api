import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import { calculateTruckSettlement } from '../src/modules/sales/invoicing/application/use-cases/calculate-truck-settlement.js';
import { importTruckReturns } from '../src/modules/sales/invoicing/application/use-cases/import-truck-returns.js';
import { previewTruckSettlementPosting } from '../src/modules/sales/invoicing/application/use-cases/preview-truck-settlement-posting.js';
import { truckDeliveryBranches, type TruckSettlementLine } from '../src/modules/sales/invoicing/domain/truck-settlement.js';
import type { TruckSettlementAccountingSource } from '../src/modules/sales/invoicing/domain/truck-settlement-accounting.js';
import type { TruckPostingSource } from '../src/modules/sales/invoicing/domain/truck-settlement-posting.js';
import { PostgresTruckSettlementConfirmation } from '../src/modules/sales/invoicing/infrastructure/datasources/postgres-truck-settlement-confirmation.js';
import { PostgresTruckSettlements } from '../src/modules/sales/invoicing/infrastructure/datasources/postgres-truck-settlements.js';
import type { PostgresConnectionFactory } from '../src/shared/infrastructure/database/postgres-pool.js';

it('reproduce el caso nativo FA25677 con devolución B y confirma una sola vez', async () => {
  const db = new PGlite();
  const connect: PostgresConnectionFactory = async () => ({
    async query<T extends object>(sql: string, values?: unknown[]) {
      if (values) return db.query<T>(sql, values);
      return { rows: ((await db.exec(sql)).at(-1)?.rows ?? []) as T[] };
    },
    release() {},
  });
  const store = new PostgresTruckSettlements(connect, () => true);
  const source: TruckPostingSource = {
    number: 'FA25677', warehouse: '01', warehouses: ['01'], existingDocuments: [],
    movements: { CA: [{ company: 1, module: 4, effect: -1 }], CB: [{ company: 2, module: 4, effect: -1 }],
      CC: [{ company: 3, module: 4, effect: -1 }] },
    payees: { driver: { code: 'Q1', exists: true }, helper: { code: 'Q2', exists: true },
      secondHelper: { code: '', exists: false } },
  };
  const draft = { content: 'B\r\n01202300,2\r\n', undeliveredBranchIds: [] };
  const lines: TruckSettlementLine[] = [{
    lineId: 1, code: '01202300', description: 'CODO', branch: 10001, agent: '0',
    quantity: 2, price: 291.93357, amount: 583.86714, returnA: 0, returnB: 0, returnC: 0,
  }];
  const load = async () => {
    const imported = await importTruckReturns(draft.content, async () => new Map([['01202300', '01202300']]));
    const result = await calculateTruckSettlement(
      { lines, branches: truckDeliveryBranches(lines), settled: false, active: true }, imported, draft.undeliveredBranchIds, {
        async returnProducts() { return new Map([['01202300', { description: 'CODO', price: 14.26 }]]); },
        async bonusTiers() { return [{ threshold: 900, bonus: 50 }]; },
      },
    );
    return { source, preview: previewTruckSettlementPosting(result, source) };
  };
  const accounting: TruckSettlementAccountingSource = {
    invoiceId: 346532, customerId: 22024, customerCode: 'PCOYMA', customerName: 'CLIENTE QA', number: source.number,
    issuedAt: '2025-12-31', dueAt: null, orderNumber: '', currency: 1, exchangeRate: 1,
    warehouseStock: true, customerExists: true, childType: { code: 'F', vat: 16 },
    products: [{ id: 3248, code: '01202300', description: 'CODO', unit: 'PZ', cost: 194.6284, taxCategory: 0,
      service: false, usesLayers: false }],
    suppliers: { driver: 7529, helper: 7530, secondHelper: 0 }, hasPayableDocuments: false,
  };
  const action = new PostgresTruckSettlementConfirmation(store, async () => accounting,
    async () => accounting.customerId, () => true, () => '2026-12-01');
  const actor = { id: 'qa', legacyId: 3, captureFrom: null, captureUntil: null };
  try {
    const preview = await action.preview(346532, actor, load);
    expect(preview.confirmation).toMatchObject({ revision: expect.stringMatching(/^[a-f0-9]{64}$/), reason: null });
    const input = { ...draft, revision: preview.confirmation.revision!, requestKey: randomUUID() };
    await expect(action.confirm(346532, actor, { ...input, revision: '0'.repeat(64) }, load)).rejects.toMatchObject({
      code: 'TRUCK_SETTLEMENT_STALE',
    });
    const receipt = await action.confirm(346532, actor, input, load);
    expect(receipt.documents.map(({ number, warehouse, total }) => [number, warehouse, total])).toEqual([
      ['FA25677A', '01', 0], ['FA25677B', '01A', -33.56], ['FA25677C', '01', 0],
    ]);
    expect(receipt.credits.map(({ movement, amount }) => [movement, amount])).toEqual([['CB', -33.56]]);
    expect((677.29 + receipt.credits.reduce((sum, credit) => sum + credit.amount, 0)).toFixed(2)).toBe('643.73');
    expect(receipt.commissions.map(({ code, movement, amount }) => [code, movement, amount])).toEqual([
      ['Q1', 'CC', -50], ['Q2', 'CC', -20],
    ]);
    await expect(action.confirm(346532, actor, input, async () => { throw new Error('El reintento no relee el cálculo'); }))
      .resolves.toEqual(receipt);
    expect((await db.query('SELECT warehouse,quantity::float8 FROM tuvansa.inventory_adjustment_stock ORDER BY warehouse')).rows)
      .toEqual([{ warehouse: '01A', quantity: 2 }]);
  } finally {
    await db.close();
  }
});
