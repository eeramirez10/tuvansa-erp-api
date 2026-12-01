import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import {
  createTruckSettlementSupplier, lockSupplierCatalogWrites,
} from '../src/modules/accounts-payable/suppliers/infrastructure/datasources/postgres-supplier-catalog-data-source.js';
import type { MovementDocument, MovementLine } from '../src/modules/inventories/movements/domain/entities/inventory-movement.js';
import {
  PostgresInventoryAdjustmentsDataSource, recordTruckReturnInventory,
} from '../src/modules/inventories/movements/infrastructure/datasources/postgres-inventory-adjustments.js';
import type { TruckSettlementReceipt } from '../src/modules/sales/invoicing/domain/truck-settlement-receipt.js';
import {
  allocateTruckSettlementEntryIds, PostgresTruckSettlements, truckSettlementsOn,
} from '../src/modules/sales/invoicing/infrastructure/datasources/postgres-truck-settlements.js';
import type { PostgresClient, PostgresConnectionFactory } from '../src/shared/infrastructure/database/postgres-pool.js';

it('registra los folios, existencias y auxiliares una vez en una sola transacción', async () => {
  const db = new PGlite();
  let available = Promise.resolve();
  const connect: PostgresConnectionFactory = async () => {
    const ready = available;
    let release!: () => void;
    available = new Promise<void>((resolve) => { release = resolve; });
    await ready;
    return {
      async query<T extends object>(sql: string, values?: unknown[]) {
        if (values) return db.query<T>(sql, values);
        return { rows: ((await db.exec(sql)).at(-1)?.rows ?? []) as T[] };
      },
      release,
    };
  };
  const action = new PostgresTruckSettlements(connect, () => true);
  const input = { invoiceId: 346532, customerId: 3514, actorId: 'qa', requestKey: randomUUID(), fingerprint: 'a'.repeat(64) };
  const header: Omit<MovementDocument['header'], 'id' | 'document'> = {
    date: '2026-12-01', reference: 'FA25677', reference2: '', warehouse: '01', supplierCode: '',
    customerCode: 'PCOYMA', customerName: 'QA', type: 'F', status: 0, company: 1, userId: 3, inventoryFlag: 1, billingFlag: 1,
  };
  const line: Omit<MovementLine, 'id'> = {
    productId: 2553, productCode: '01202300', description: 'CODO', quantity: 2, unit: 'PZ', cost: 10, price: 14.26,
    invoicedQuantity: -2, pieces: 0, piecesText: '', warehouse: '01', type: 'F', lotId: 0, userId: 3,
  };
  let fail = true;
  let attempts = 0;
  const post = async (client: PostgresClient): Promise<TruckSettlementReceipt> => {
    attempts++;
    const documents: TruckSettlementReceipt['documents'] = [];
    for (const item of [
      { type: 'A', warehouse: '01', lines: [line], total: -33.52 },
      { type: 'B', warehouse: '01A', lines: [], total: 0 },
      { type: 'C', warehouse: '01', lines: [{ ...line, quantity: 0.1 }, { ...line, quantity: -0.1 }], total: 0 },
    ] as const) {
      const { header: recorded } = await recordTruckReturnInventory(client, header.reference + item.type, { ...header, warehouse: item.warehouse },
        [...item.lines], randomUUID(), input.fingerprint);
      documents.push({ id: recorded.id, number: recorded.document, type: item.type, warehouse: recorded.warehouse, total: item.total });
    }
    const [creditId, commissionId] = await allocateTruckSettlementEntryIds(client, 2);
    await client.query('INSERT INTO test_settlement_ledger (id,amount) VALUES ($1,$2),($3,$4)', [creditId, -33.52, commissionId, -50]);
    await lockSupplierCatalogWrites(client);
    const supplierId = await createTruckSettlementSupplier(client, 'QAD');
    if (fail) throw new Error('Fallo simulado después de escribir los auxiliares');
    return {
      invoiceId: input.invoiceId, number: header.reference, date: header.date, userId: header.userId,
      origin: { issuedAt: '2025-12-31', dueAt: null, orderNumber: '' },
      documents, credits: [{ id: creditId!, movement: 'CA', amount: -33.52 }],
      commissions: [{ id: commissionId!, supplierId, code: 'QAD', role: 'driver', movement: 'CC', amount: -50, createdSupplier: true }],
    };
  };
  const counts = `SELECT (SELECT count(*)::int FROM tuvansa.truck_settlements) AS settlements,
    (SELECT count(*)::int FROM tuvansa.inventory_adjustments) AS documents,
    (SELECT count(*)::int FROM tuvansa.inventory_adjustment_stock) AS stock,
    (SELECT count(*)::int FROM test_settlement_ledger) AS ledger,
    (SELECT count(*)::int FROM tuvansa.supplier_catalog) AS suppliers`;

  try {
    await db.exec('CREATE TABLE test_settlement_ledger (id bigint PRIMARY KEY, amount numeric NOT NULL)');
    await expect(action.confirm(input, post)).rejects.toMatchObject({ code: 'TRUCK_SETTLEMENT_UNAVAILABLE' });
    expect((await db.query(counts)).rows).toEqual([{ settlements: 0, documents: 0, stock: 0, ledger: 0, suppliers: 0 }]);

    fail = false;
    const [receipt, replay] = await Promise.all([action.confirm(input, post), action.confirm(input, post)]);
    expect(replay).toEqual(receipt);
    expect(attempts).toBe(2);
    await expect(action.confirm({ ...input, actorId: 'other-user' }, post)).rejects.toMatchObject({ code: 'TRUCK_SETTLEMENT_REQUEST_REUSED' });
    await expect(action.confirm({ ...input, fingerprint: 'b'.repeat(64) }, post)).rejects.toMatchObject({ code: 'TRUCK_SETTLEMENT_REQUEST_REUSED' });
    await expect(action.confirm({ ...input, requestKey: randomUUID() }, post)).rejects.toMatchObject({ code: 'TRUCK_SETTLEMENT_ALREADY_SETTLED' });
    expect((await db.query(counts)).rows).toEqual([{ settlements: 1, documents: 3, stock: 1, ledger: 2, suppliers: 1 }]);
    expect(receipt.documents.map(({ number, warehouse }) => [number, warehouse])).toEqual([
      ['FA25677A', '01'], ['FA25677B', '01A'], ['FA25677C', '01'],
    ]);
    expect(receipt.credits[0]?.id).toBeGreaterThanOrEqual(8000000000000);
    const { rows: [entry] } = await db.query<{ movement: MovementDocument }>(
      "SELECT movement FROM tuvansa.inventory_adjustments WHERE document_no='FA25677A'",
    );
    expect(await new PostgresInventoryAdjustmentsDataSource().canCancel(entry!.movement)).toContain('liquidación de camión');
    expect((await db.query('SELECT warehouse,quantity::float8 FROM tuvansa.inventory_adjustment_stock')).rows)
      .toEqual([{ warehouse: '01', quantity: 2 }]);
    expect((await db.query<{ movement: MovementDocument }>("SELECT movement FROM tuvansa.inventory_adjustments WHERE document_no='FA25677C'"))
      .rows[0]?.movement.totals).toEqual({ quantity: 0, cost: 0 });

    const client = await connect();
    try {
      const posting = [{ invoiceId: input.invoiceId, customerId: input.customerId, result: receipt }];
      await expect(truckSettlementsOn(client, { invoiceIds: [input.invoiceId] })).resolves.toEqual(posting);
      await expect(truckSettlementsOn(client, { customerIds: [input.customerId] })).resolves.toEqual(posting);
      await expect(truckSettlementsOn(client, { supplierIds: [receipt.commissions[0]!.supplierId] })).resolves.toEqual(posting);
      await expect(truckSettlementsOn(client, { supplierIds: [52] })).resolves.toEqual([]);
    } finally { client.release(); }
  } finally { await db.close(); }
}, 15000);
