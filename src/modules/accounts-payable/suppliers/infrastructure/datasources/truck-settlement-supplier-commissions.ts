import { readTruckSettlements } from '../../../../sales/invoicing/infrastructure/datasources/postgres-truck-settlements.js';

export async function readTruckSupplierCommissions(supplierIds: readonly number[]) {
  if (!supplierIds.length) return [];
  const selected = new Set(supplierIds);
  const postings = await readTruckSettlements({ supplierIds });
  return postings.flatMap(({ result: { number, date, userId, commissions } }) =>
    commissions.filter(({ supplierId, amount }) => selected.has(supplierId) && amount !== 0)
      .map((commission) => ({ ...commission, number, date, userId })),
  );
}
