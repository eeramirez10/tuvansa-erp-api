import { ApplicationError } from '../../../../../shared/domain/errors/application-error.js';
import type {
  TruckReturn, TruckSettlementCalculation, TruckSettlementLoad, TruckSettlementReferences,
} from '../../domain/truck-settlement.js';

function commissionTablePercentage(deliveryPercentage: number | null): number {
  if (deliveryPercentage === null) return 0;
  if (deliveryPercentage >= 97) return 100;
  if (deliveryPercentage >= 95) return 90;
  if (deliveryPercentage >= 90) return 80;
  if (deliveryPercentage >= 50) return 25;
  return 0;
}

export async function calculateTruckSettlement(
  load: TruckSettlementLoad,
  imported: readonly TruckReturn[],
  undeliveredBranchIds: readonly number[],
  references: TruckSettlementReferences,
): Promise<TruckSettlementCalculation> {
  if (load.settled) throw new ApplicationError('El documento ya ha sido liquidado.', 'TRUCK_SETTLEMENT_ALREADY_SETTLED', 409);
  const selectedIds = new Set(undeliveredBranchIds);
  const branches = load.branches.map((entry) => ({ ...entry, undelivered: selectedIds.delete(entry.id) }));
  if (selectedIds.size) {
    throw new ApplicationError('Las sucursales cambiaron. Vuelve a cargar el folio.', 'TRUCK_SETTLEMENT_BRANCH_INVALID', 422);
  }

  const undelivered = new Set(branches.filter((entry) => entry.undelivered).map((entry) => entry.branch));
  const lines = load.lines.map((line) => ({ ...line, returnA: undelivered.has(line.branch) ? line.quantity : 0 }));
  const returns = imported.map((entry) => ({ ...entry, previousReturns: 0 }));
  const typeA = new Map(returns.filter((entry) => entry.type === 'A').map((entry) => [entry.code, entry]));
  // EFACT#23/100–101 transfer undelivered quantities to the de devs column.
  for (const line of lines) {
    if (line.returnA <= 0) continue;
    let entry = typeA.get(line.code);
    if (!entry) {
      entry = { code: line.code, type: 'A', quantity: 0, previousReturns: 0 };
      typeA.set(line.code, entry);
      returns.push(entry);
    }
    entry.previousReturns += line.returnA;
  }

  const extraReturns = returns.filter((entry) =>
    ['A', 'B', 'C'].includes(entry.type) && entry.quantity !== entry.previousReturns);
  const [products, tiers] = await Promise.all([
    references.returnProducts([...new Set(extraReturns.map((entry) => entry.code))]),
    references.bonusTiers(),
  ]);
  // EFACT#23/102 changes the price and quantity but carries ZGE04 from the last invoice line.
  const lastLine = lines.at(-1);
  for (const entry of extraReturns) {
    const product = products.get(entry.code);
    const quantity = entry.quantity - entry.previousReturns;
    lines.push({
      lineId: null, code: entry.code, description: product?.description ?? '', branch: 999999,
      agent: lastLine?.agent ?? '0', quantity: 0, price: product?.price ?? 0, amount: lastLine?.amount ?? 0,
      returnA: entry.type === 'A' ? quantity : 0,
      returnB: entry.type === 'B' ? quantity : 0,
      returnC: entry.type === 'C' ? quantity : 0,
    });
  }

  const subtotal = lines.reduce((sum, line) => sum + line.amount, 0);
  const delivered = branches.filter((entry) => !entry.undelivered).length;
  const deliveryPercentage = branches.length ? delivered / branches.length * 100 : null;
  const tablePercentage = commissionTablePercentage(deliveryPercentage);
  // EFACT#23/103–104 use a strict threshold and a nominal bonus, plus 1.75 per delivery above 100.
  const salesVolume = Math.round(subtotal);
  const bonus = [...tiers].sort((left, right) => left.threshold - right.threshold)
    .findLast((tier) => tier.threshold < salesVolume)?.bonus ?? 0;
  const commission = Number((bonus * tablePercentage / 100 + Math.max(0, delivered - 100) * 1.75).toFixed(2));

  return { lines, branches, returns, subtotal, deliveredPercentage: deliveryPercentage, tablePercentage, commission };
}
