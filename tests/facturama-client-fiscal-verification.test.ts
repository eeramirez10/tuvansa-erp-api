import { expect, it, vi } from 'vitest';
import { FacturamaClientFiscalVerification } from '../src/modules/accounts-receivable/clients/infrastructure/services/facturama-client-fiscal-verification.js';

const values = { taxId: 'AAA010101AAA', name: 'RECEPTOR QA', postalCode: '01000', fiscalRegime: '601' };

it('sólo consulta el endpoint sandbox y mantiene el cero inicial del código postal', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    ExistRfc: true, MatchName: false, MatchZipCode: true, MatchFiscalRegime: false,
  }));
  const adapter = new FacturamaClientFiscalVerification('qa', 'sandbox', fetcher);
  await expect(adapter.verify(values)).resolves.toEqual({
    status: 'checked', fields: { taxId: true, name: false, postalCode: true, fiscalRegime: false },
  });
  expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://apisandbox.facturama.mx/customers/validate', expect.objectContaining({
    method: 'POST', redirect: 'error',
    headers: { Authorization: 'Basic ' + Buffer.from('qa:sandbox').toString('base64'), Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ Rfc: values.taxId, Name: values.name, ZipCode: '01000', FiscalRegime: 601 }),
  }));
});

it('deja sin cotejar los demás campos si el proveedor no localiza el RFC', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    ExistRfc: false, MatchName: false, MatchZipCode: false, MatchFiscalRegime: false,
  }));
  const adapter = new FacturamaClientFiscalVerification('qa', 'sandbox', fetcher);
  await expect(adapter.verify(values)).resolves.toEqual({
    status: 'checked', fields: { taxId: false, name: null, postalCode: null, fiscalRegime: null },
  });
});

it('distingue errores HTTP y respuestas incompletas', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('vendor details', { status: 429 }))
    .mockResolvedValueOnce(Response.json({ ExistRfc: true }));
  const adapter = new FacturamaClientFiscalVerification('qa', 'sandbox', fetcher);
  await expect(adapter.verify(values)).resolves.toEqual({ status: 'unavailable', reason: 'temporary' });
  await expect(adapter.verify(values)).resolves.toEqual({ status: 'invalid-response' });
});
