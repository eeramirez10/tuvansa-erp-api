import { describe, expect, it } from 'vitest';
import { calculateTruckSettlement } from '../src/modules/sales/invoicing/application/use-cases/calculate-truck-settlement.js';
import { truckDeliveryBranches } from '../src/modules/sales/invoicing/domain/truck-settlement.js';
import type { TruckSettlementLine, TruckSettlementLoad, TruckSettlementReferences } from '../src/modules/sales/invoicing/domain/truck-settlement.js';

const product = '01202300';
const invoiceLine: TruckSettlementLine = {
  lineId: 1, code: product, description: 'CODO DE ACERO', branch: 10001, agent: '0',
  quantity: 2, price: 291.93357, amount: 583.86714, returnA: 0, returnB: 0, returnC: 0,
};

function load(lines = [invoiceLine]): TruckSettlementLoad {
  return { lines, branches: truckDeliveryBranches(lines), settled: false, active: true };
}

const references: TruckSettlementReferences = {
  async returnProducts() { return new Map([[product, { description: 'CODO DE ACERO', price: 14.26 }]]); },
  async bonusTiers() { return [{ threshold: 900, bonus: 50 }]; },
};

describe('Calcula en Liquidación camión', () => {
  it('reproduce el subtotal base y el importe que OMNIS arrastra a la devolución de FA25677', async () => {
    const source = load();
    const withoutReturn = await calculateTruckSettlement(source, [], [], references);
    expect(withoutReturn).toMatchObject({ subtotal: 583.86714, deliveredPercentage: 100, tablePercentage: 100, commission: 0 });

    const withReturn = await calculateTruckSettlement(source, [{ code: product, type: 'A', quantity: 1, previousReturns: 0 }], [], references);
    expect(withReturn).toMatchObject({ subtotal: 1167.73428, deliveredPercentage: 100, tablePercentage: 100, commission: 50 });
    expect(withReturn.lines[1]).toMatchObject({
      lineId: null, branch: 999999, price: 14.26, amount: 583.86714, returnA: 1, returnB: 0, returnC: 0,
    });

    const undelivered = await calculateTruckSettlement(source, withReturn.returns, [1], references);
    expect(undelivered).toMatchObject({ subtotal: 1167.73428, deliveredPercentage: 0, tablePercentage: 0, commission: 0 });
    expect(undelivered.returns[0]?.previousReturns).toBe(2);
    expect(undelivered.lines.map(({ returnA }) => returnA)).toEqual([2, -1]);
    expect(source.lines).toEqual([invoiceLine]);
  });

  it('reconcilia el archivo con las piezas de una sucursal no entregada y conserva B y C', async () => {
    const source = load([invoiceLine, { ...invoiceLine, lineId: 2, branch: 10002 }]);
    const returns = ['A', 'B', 'C'].map((type) => ({ code: product, type, quantity: 1, previousReturns: 0 }));
    const result = await calculateTruckSettlement(source, returns, [1], references);
    expect(result).toMatchObject({ deliveredPercentage: 50, tablePercentage: 25, commission: 12.5 });
    expect(result.returns[0]).toMatchObject({ type: 'A', quantity: 1, previousReturns: 2 });
    expect(result.lines.map(({ returnA, returnB, returnC }) => [returnA, returnB, returnC])).toEqual([
      [2, 0, 0], [0, 0, 0], [-1, 0, 0], [0, 1, 0], [0, 0, 1],
    ]);
  });

  it('muestra un porcentaje indeterminado cuando la factura carece de sucursales de entrega', async () => {
    const source = load([{ ...invoiceLine, branch: 0 }]);
    await expect(calculateTruckSettlement(source, [], [], references)).resolves.toMatchObject({
      branches: [], deliveredPercentage: null, tablePercentage: 0, commission: 0,
    });
  });

  it('rechaza una sucursal ajena y una factura ya liquidada', async () => {
    await expect(calculateTruckSettlement(load(), [], [99], references)).rejects.toMatchObject({
      code: 'TRUCK_SETTLEMENT_BRANCH_INVALID',
    });
    await expect(calculateTruckSettlement({ ...load(), settled: true }, [], [], references)).rejects.toMatchObject({
      code: 'TRUCK_SETTLEMENT_ALREADY_SETTLED',
    });
  });
});
