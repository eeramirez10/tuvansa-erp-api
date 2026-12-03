import { expect, it, vi } from 'vitest';
import { FacturandolaClientFiscalVerification } from '../src/modules/accounts-receivable/clients/infrastructure/services/facturandola-client-fiscal-verification.js';
import { FacturaDigitalClientFiscalVerification } from '../src/modules/accounts-receivable/clients/infrastructure/services/factura-digital-client-fiscal-verification.js';

const values = { taxId: 'AAA010101AAA', name: 'RECEPTOR QA', postalCode: '01000', fiscalRegime: '601' };

it.each([[true, true], [false, false], [0, false], [1, true]])('consulta sólo el RFC y convierte lrfc_exists=%s', async (exists, matched) => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    data: [{ rfc: values.taxId, lrfc_exists: exists, lco_exists: '1' }],
  }));
  const adapter = new FacturandolaClientFiscalVerification(fetcher);
  await expect(adapter.verify(values)).resolves.toEqual({
    status: 'checked', fields: { taxId: matched, name: null, postalCode: null, fiscalRegime: null },
  });
  expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://api-sandbox.facturandola.com/api/v1/tools/rfc/validate',
    expect.objectContaining({ method: 'POST', redirect: 'error', body: JSON.stringify({ rfcs: [values.taxId] }) }));
});

it('distingue indisponibilidad, RFC ajeno, lista vacía y estado no reconocido', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('vendor detail', { status: 429 }))
    .mockResolvedValueOnce(Response.json({ data: [{ rfc: 'ZZZ000101000', lrfc_exists: true }] }))
    .mockResolvedValueOnce(Response.json({ data: [] }))
    .mockResolvedValueOnce(Response.json({ data: [{ rfc: values.taxId, lrfc_exists: '0' }] }));
  const adapter = new FacturandolaClientFiscalVerification(fetcher);
  await expect(adapter.verify(values)).resolves.toEqual({ status: 'unavailable', reason: 'temporary' });
  for (let attempt = 0; attempt < 3; attempt++) {
    await expect(adapter.verify(values)).resolves.toEqual({ status: 'invalid-response' });
  }
});

it('coteja los cuatro campos con Factura Digital y conserva el código postal como texto', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ code: 200, short: 'OK' }));
  const adapter = new FacturaDigitalClientFiscalVerification('qa-key', 'sandbox', fetcher);
  await expect(adapter.verify(values)).resolves.toEqual({
    status: 'checked', fields: { taxId: true, name: true, postalCode: true, fiscalRegime: true },
  });
  expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://sandbox-app.facturadigital.com.mx/api/v5/validator/fiscalinfo',
    expect.objectContaining({ redirect: 'error', headers: {
      Accept: 'application/json', 'X-Api-Key': 'qa-key', Rfc: values.taxId,
      Nombre: values.name, Codigopostal: '01000', Regimen: '601',
    } }));
});

it('usa exclusivamente el endpoint de producción con su llave y distingue el saldo agotado', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ code: '601' }, { status: 400 }));
  const adapter = new FacturaDigitalClientFiscalVerification('qa-production', 'production', fetcher);
  expect(adapter.mode).toBe('factura-digital-production');
  await expect(adapter.verify(values)).resolves.toEqual({ status: 'unavailable', reason: 'no-credits' });
  expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://app.facturadigital.com.mx/api/v5/validator/fiscalinfo',
    expect.objectContaining({ redirect: 'error', headers: expect.objectContaining({ 'X-Api-Key': 'qa-production' }) }));
});

it('distingue una discrepancia fiscal de una incompatibilidad del uso G03', async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ code: 400, short: 'Wrong Data', sat_code: 'CFDI40145' }, { status: 400 }))
    .mockResolvedValueOnce(Response.json({ code: 400, short: 'Wrong Data', sat_code: 'CFDI40161' }));
  const adapter = new FacturaDigitalClientFiscalVerification('qa-key', 'sandbox', fetcher);
  await expect(adapter.verify(values)).resolves.toEqual({
    status: 'checked', fields: { taxId: null, name: false, postalCode: null, fiscalRegime: null },
  });
  await expect(adapter.verify(values)).resolves.toEqual({ status: 'unsupported-regime' });
});
