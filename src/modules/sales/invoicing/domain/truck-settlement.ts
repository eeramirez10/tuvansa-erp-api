import type { TruckSettlementReceipt } from './truck-settlement-receipt.js';

export type TruckReturn = { code: string; type: string; quantity: number; previousReturns: number };

export type TruckSettlementLine = {
  lineId: number | null;
  code: string;
  description: string;
  branch: number;
  agent: string;
  quantity: number;
  price: number;
  amount: number;
  returnA: number;
  returnB: number;
  returnC: number;
};

export type TruckSettlementBranch = { id: number; branch: number; undelivered: boolean };

export type TruckSettlementLoad = {
  lines: TruckSettlementLine[];
  branches: TruckSettlementBranch[];
  settled: boolean;
  active: boolean;
  receipt?: TruckSettlementReceipt;
};

export type TruckSettlementCalculation = Pick<TruckSettlementLoad, 'lines' | 'branches'> & {
  returns: TruckReturn[];
  subtotal: number;
  deliveredPercentage: number | null;
  tablePercentage: number;
  commission: number | null;
};

export type TruckSettlementProduct = { description: string; price: number };
export type TruckBonusTier = { threshold: number; bonus: number };

export interface TruckSettlementReferences {
  returnProducts(codes: string[]): Promise<ReadonlyMap<string, TruckSettlementProduct>>;
  bonusTiers(): Promise<TruckBonusTier[]>;
}

export const roundTruckPesos = (amount: number): number => Math.sign(amount) * Math.round(Math.abs(amount));

export function truckDeliveryBranches(lines: readonly TruckSettlementLine[]): TruckSettlementBranch[] {
  const branches: TruckSettlementBranch[] = [];
  for (const [index, line] of lines.entries()) {
    // EFACT#23/28 adds an entry at the end of each group. The branch after the last row is zero.
    if (line.branch !== (lines[index + 1]?.branch ?? 0)) {
      branches.push({ id: index + 1, branch: line.branch, undelivered: false });
    }
  }
  return branches;
}
