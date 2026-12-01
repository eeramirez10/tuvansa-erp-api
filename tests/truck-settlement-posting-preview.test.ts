import { describe, expect, it } from 'vitest';
import { previewTruckSettlementPosting } from '../src/modules/sales/invoicing/application/use-cases/preview-truck-settlement-posting.js';
import type { TruckSettlementCalculation } from '../src/modules/sales/invoicing/domain/truck-settlement.js';
import type { TruckPostingSource } from '../src/modules/sales/invoicing/domain/truck-settlement-posting.js';

const calculation: TruckSettlementCalculation = {
  lines: [{
    lineId: null, code: '01202300', description: 'CODO DE ACERO', branch: 999999, agent: '0',
    quantity: 0, price: 14.26, amount: 583.86714, returnA: 1, returnB: 2, returnC: 0,
  }],
  branches: [], returns: [], subtotal: 1167.73428, deliveredPercentage: 100, tablePercentage: 100, commission: 50,
};

const source: TruckPostingSource = {
  number: 'FA25677', warehouse: '01', warehouses: ['01'],
  movements: {
    CA: [{ company: 1, module: 4, effect: -1 }],
    CB: [{ company: 2, module: 4, effect: -1 }],
    CC: [{ company: 3, module: 4, effect: -1 }],
  },
  payees: {
    driver: { code: 'QAD', exists: true },
    helper: { code: 'QAH', exists: true },
    secondHelper: { code: '000', exists: false },
  },
  existingDocuments: ['FA25677C'],
};

describe('Vista previa de Genera liquidación', () => {
  it('mantiene los tres folios nativos, el almacén alterno de B y los tipos del catálogo global', () => {
    const { documents } = previewTruckSettlementPosting(calculation, source);
    expect(documents).toEqual([
      { number: 'FA25677A', type: 'A', movement: 'CA', warehouse: '01', warehouseConfigured: true,
        movementTypes: source.movements.CA, exists: false, lines: [{ code: '01202300', quantity: 1, branch: 999999, price: 14.26 }] },
      { number: 'FA25677B', type: 'B', movement: 'CB', warehouse: '01A', warehouseConfigured: false,
        movementTypes: source.movements.CB, exists: false, lines: [{ code: '01202300', quantity: 2, branch: 999999, price: 14.26 }] },
      { number: 'FA25677C', type: 'C', movement: 'CC', warehouse: '01', warehouseConfigured: true,
        movementTypes: source.movements.CC, exists: true, lines: [] },
    ]);
  });

  it('distingue el bono nominal y la existencia de cada proveedor', () => {
    const { payees } = previewTruckSettlementPosting(calculation, source);
    expect(payees).toEqual([
      { role: 'driver', code: 'QAD', exists: true, nominalAmount: 50 },
      { role: 'helper', code: 'QAH', exists: true, nominalAmount: 20 },
    ]);
    const withSecondHelper = { ...source, payees: { ...source.payees, secondHelper: { code: 'QAS', exists: false } } };
    expect(previewTruckSettlementPosting(calculation, withSecondHelper).payees[2]).toEqual({
      role: 'secondHelper', code: 'QAS', exists: false, nominalAmount: 20,
    });
  });
});
