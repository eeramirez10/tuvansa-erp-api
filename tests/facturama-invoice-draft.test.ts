import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InvoiceProps } from '../src/modules/sales/invoicing/domain/entities/invoice.js';
import { facturamaInvoiceDraft } from '../src/modules/sales/invoicing/infrastructure/datasources/facturama-invoice-draft.js';

const { history, catalog } = vi.hoisted(() => ({ history: vi.fn(), catalog: vi.fn() }));
vi.mock('../src/shared/infrastructure/datasources/omnis-history/read-history.js', () => ({ readHistory: history }));
vi.mock('../src/modules/accounts-receivable/clients/infrastructure/datasources/postgres-client-catalog.js', () => ({ clientCatalogRecord: catalog }));

const invoice = {
  id: 7100000000000, number: 'FQ000002', customer: { id: 37 }, dates: { issuedAt: '2026-11-20', dueAt: '2026-12-20' },
  currency: { id: 1 }, totals: { subtotal: 100, discount: 10, tax: 14.4, total: 104.4, freight: 0, insurance: 0, other: 0, exciseTax: 0 },
  lines: [{ id: 11, productId: 72, productCode: ' TUB-012 ', description: 'Tubo de acero inoxidable', fulfilledQuantity: 2, grossPrice: 50, amount: 90 }],
} as InvoiceProps;
const receiver = { rfc: 'ACA090213JQ1', name: 'CLIENTE ORIGEN QA', zip: '86991', regime: '601', active: 1 };
const product = { id: '72', product: '40171500', unit: 'H87' };

beforeEach(() => {
  history.mockReset();
  catalog.mockReset().mockResolvedValue(null);
  history.mockResolvedValueOnce([receiver]).mockResolvedValueOnce([product]);
});

describe('vista previa de Facturama Sandbox', () => {
  it('usa la identidad de la factura, sus correcciones y los conceptos originales', async () => {
    catalog.mockResolvedValue({ changes: { name: 'CLIENTE CORREGIDO QA', postalCode: '42501' }, deleted: false, blocked: null });
    const draft = await facturamaInvoiceDraft(invoice);
    if ('reason' in draft) throw new Error(draft.reason);
    const expectedReceiver = { taxId: receiver.rfc, name: 'CLIENTE CORREGIDO QA', postalCode: '42501', fiscalRegime: '601' };
    expect(draft.preview.receiver).toEqual(expectedReceiver);
    expect(draft.preview.cfdiUses.map(use => use.code)).toContain('G01');
    expect(draft.preview.cfdiUses.map(use => use.code)).not.toContain('D01');
    expect(draft.preview.items).toEqual([{
      code: 'TUB-012', description: 'Tubo de acero inoxidable', productCode: product.product, unitCode: product.unit,
      quantity: 2, unitPrice: 50, subtotal: 100, discount: 10, tax: 14.4, total: 104.4,
    }]);
    expect(draft.request('G01')).toMatchObject({
      Folio: '000002', Serie: 'FQ',
      Receiver: { Rfc: receiver.rfc, Name: 'CLIENTE CORREGIDO QA', TaxZipCode: '42501', FiscalRegime: '601', CfdiUse: 'G01' },
      Items: [{ IdentificationNumber: 'TUB-012', Description: 'Tubo de acero inoxidable', ProductCode: product.product, UnitCode: product.unit }],
    });
    expect(history.mock.calls.map(([, values]) => values)).toEqual([[37], [72]]);
  });

  it.each([
    [{ rfc: 'ACA090231JQ1' }, 'RFC'],
    [{ name: '' }, 'razón social'],
    [{ zip: '00000' }, 'código postal'],
    [{ regime: '' }, 'régimen fiscal'],
    [{ regime: '605' }, 'régimen fiscal'],
  ])('bloquea un dato fiscal incorrecto %j', async (values, field) => {
    history.mockReset().mockResolvedValueOnce([{ ...receiver, ...values }]);
    await expect(facturamaInvoiceDraft(invoice)).resolves.toEqual({ reason: expect.stringContaining(field) });
    expect(history).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ product: '99999999' }, 'clave SAT de producto'],
    [{ unit: 'QQQ' }, 'clave SAT de unidad'],
  ])('bloquea una clave SAT incorrecta %j', async (values, field) => {
    history.mockReset().mockResolvedValueOnce([receiver]).mockResolvedValueOnce([{ ...product, ...values }]);
    await expect(facturamaInvoiceDraft(invoice)).resolves.toEqual({ reason: expect.stringContaining(field) });
  });

  it('cambia la revisión al corregir al receptor', async () => {
    const before = await facturamaInvoiceDraft(invoice);
    history.mockResolvedValueOnce([{ ...receiver, name: 'CLIENTE EDITADO QA' }]).mockResolvedValueOnce([product]);
    const after = await facturamaInvoiceDraft(invoice);
    if ('reason' in before || 'reason' in after) throw new Error('La vista previa debe estar disponible');
    expect(after.preview.version).not.toBe(before.preview.version);
  });
});
