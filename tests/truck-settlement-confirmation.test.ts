import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import { previewTruckSettlementPosting } from '../src/modules/sales/invoicing/application/use-cases/preview-truck-settlement-posting.js';
import type { TruckSettlementAccountingSource } from '../src/modules/sales/invoicing/domain/truck-settlement-accounting.js';
import type { TruckPostingSource } from '../src/modules/sales/invoicing/domain/truck-settlement-posting.js';
import { PostgresTruckSettlementConfirmation } from '../src/modules/sales/invoicing/infrastructure/datasources/postgres-truck-settlement-confirmation.js';
import { PostgresTruckSettlements } from '../src/modules/sales/invoicing/infrastructure/datasources/postgres-truck-settlements.js';
import type { PostgresConnectionFactory } from '../src/shared/infrastructure/database/postgres-pool.js';

it('confirma el mismo cálculo una vez, aplica existencias por almacén y conserva el signo de los auxiliares', async () => {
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
    payees: { driver: { code: 'QAD', exists: true }, helper: { code: 'QAH', exists: true },
      secondHelper: { code: '', exists: false } },
  };
  const load = async () => ({ source, preview: previewTruckSettlementPosting({
    lines: [{ lineId: null, code: '01202300', description: 'CODO', branch: 999999, agent: '0',
      quantity: 0, price: 14.26, amount: 583.86714, returnA: 1, returnB: 2, returnC: 0 }],
    branches: [], returns: [], subtotal: 1167.73428, deliveredPercentage: 100, tablePercentage: 100, commission: 50,
  }, source) });
  const accounting: TruckSettlementAccountingSource = {
    invoiceId: 346532, customerId: 3514, customerCode: 'QA', customerName: 'CLIENTE QA', number: source.number,
    issuedAt: '2025-12-31', dueAt: null, orderNumber: '', currency: 1, exchangeRate: 1,
    warehouseStock: true, customerExists: true, childType: { code: 'F', vat: 16 },
    products: [{ id: 2553, code: '01202300', description: 'CODO', unit: 'PZ', cost: 194.6284, taxCategory: 0,
      service: false, usesLayers: false }],
    suppliers: { driver: 51, helper: 52, secondHelper: 0 }, hasPayableDocuments: false,
  };
  const action = new PostgresTruckSettlementConfirmation(store, async () => accounting,
    async () => accounting.customerId, () => true, () => '2026-12-01');
  const actor = { id: 'qa', legacyId: 3, captureFrom: null, captureUntil: null };
  const draft = { content: 'A\r\n01202300,1\r\nB\r\n01202300,2\r\n', undeliveredBranchIds: [] };
  try {
    const preview = await action.preview(346532, actor, load);
    expect(preview.confirmation).toMatchObject({ revision: expect.stringMatching(/^[a-f0-9]{64}$/), reason: null });
    const input = { ...draft, revision: preview.confirmation.revision!, requestKey: randomUUID() };
    await expect(action.confirm(346532, actor, { ...input, revision: '0'.repeat(64) }, load)).rejects.toMatchObject({
      code: 'TRUCK_SETTLEMENT_STALE',
    });
    const receipt = await action.confirm(346532, actor, input, load);
    expect(receipt.documents.map(({ number, warehouse, total }) => [number, warehouse, total])).toEqual([
      ['FA25677A', '01', -16.28], ['FA25677B', '01A', -33.56], ['FA25677C', '01', 0],
    ]);
    expect(receipt.credits.map(({ movement, amount }) => [movement, amount])).toEqual([['CA', -16.28], ['CB', -33.56]]);
    expect(receipt.commissions.map(({ code, movement, amount }) => [code, movement, amount])).toEqual([
      ['QAD', 'CC', -50], ['QAH', 'CC', -20],
    ]);
    await expect(action.confirm(346532, actor, input, async () => { throw new Error('El reintento no relee el cálculo'); }))
      .resolves.toEqual(receipt);
    expect((await db.query('SELECT warehouse,quantity::float8 FROM tuvansa.inventory_adjustment_stock ORDER BY warehouse')).rows)
      .toEqual([{ warehouse: '01', quantity: 1 }, { warehouse: '01A', quantity: 2 }]);
  } finally {
    await db.close();
  }
});
