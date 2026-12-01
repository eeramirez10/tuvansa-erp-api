import type { TruckSettlementCalculation } from '../../domain/truck-settlement.js';
import { truckReturnTypes, type TruckPostingSource, type TruckSettlementPostingPreview } from '../../domain/truck-settlement-posting.js';

export function previewTruckSettlementPosting(
  calculation: TruckSettlementCalculation,
  source: TruckPostingSource,
): TruckSettlementPostingPreview {
  // EFACT#23/110–112 call MBASE/83 for all three suffixes before checking the quantities.
  const documents = truckReturnTypes.map((type) => {
    const number = source.number + type;
    const movement = `C${type}` as const;
    const warehouse = type === 'B' ? source.warehouse + 'A' : source.warehouse;
    return {
      number, type, movement, warehouse, warehouseConfigured: source.warehouses.includes(warehouse),
      movementTypes: source.movements[movement], exists: source.existingDocuments.includes(number),
      lines: calculation.lines.flatMap((line) => {
        const quantity = line[`return${type}`];
        return quantity === 0 ? [] : [{ code: line.code, quantity, branch: line.branch, price: line.price }];
      }),
    };
  });
  // EFACT#23/115 passes nominal amounts into MBASE/34. The movement type determines the signed amount.
  const { commission } = calculation;
  const helperAmount = commission === null ? null : Number((commission * 0.4).toFixed(2));
  const payees: TruckSettlementPostingPreview['payees'] = [
    { role: 'driver', ...source.payees.driver, nominalAmount: commission },
    { role: 'helper', ...source.payees.helper, nominalAmount: helperAmount },
  ];
  if (source.payees.secondHelper.code > '000') {
    payees.push({ role: 'secondHelper', ...source.payees.secondHelper, nominalAmount: helperAmount });
  }
  return { documents, payees };
}
