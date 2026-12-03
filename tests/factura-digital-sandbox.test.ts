import { expect, it, vi } from 'vitest';
import { FacturaDigitalSandbox } from '../src/modules/sales/invoicing/infrastructure/services/factura-digital-sandbox.js';

const uuid = '0011aa22-bb33-4cc4-8dd5-ee667788ff90';
const input = {
  NameId: '1', CfdiType: 'I', Currency: 'MXN', Date: '2026-12-03T10:30:00',
  Folio: '000004', Serie: 'FQ', ExpeditionPlace: '42501', Exportation: '01', PaymentMethod: 'PPD', PaymentForm: '99',
  Issuer: { Rfc: 'EKU9003173C9', FiscalRegime: '601' },
  Receiver: { Rfc: 'URE180429TM6', Name: 'RECEPTOR QA', FiscalRegime: '601', TaxZipCode: '01000', CfdiUse: 'G01' },
  Items: [{
    ProductCode: '81112100', IdentificationNumber: 'QA-001', UnitCode: 'H87', Description: 'Producto QA',
    Quantity: 2, UnitPrice: 50, Subtotal: 100, Discount: 10, TaxObject: '02',
    Taxes: [{ Name: 'IVA', Rate: 0.16, Base: 90, Total: 14.4, IsRetention: false }], Total: 104.4,
  }],
};
const payload = { provider: 'factura-digital', input };
const xml = `<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" Folio="000004" Serie="FQ"
  Fecha="2026-12-03T10:30:00" TipoDeComprobante="I" Moneda="MXN" MetodoPago="PPD" FormaPago="99" SubTotal="100.00"
  Descuento="10.00" Total="104.40" LugarExpedicion="42501" Exportacion="01">
  <cfdi:Emisor Rfc="EKU9003173C9" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="URE180429TM6" Nombre="RECEPTOR QA" DomicilioFiscalReceptor="01000" RegimenFiscalReceptor="601" UsoCFDI="G01"/>
  <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="81112100" NoIdentificacion="QA-001" ClaveUnidad="H87" Descripcion="Producto QA"
    Cantidad="2" ValorUnitario="50" Importe="100" Descuento="10" ObjetoImp="02">
    <cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Base="90" Importe="14.4"/>
    </cfdi:Traslados></cfdi:Impuestos></cfdi:Concepto></cfdi:Conceptos>
  <cfdi:Complemento><tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" UUID="${uuid}" RfcProvCertif="SPR190613I52"/>
  </cfdi:Complemento></cfdi:Comprobante>`;
const base = 'https://sandbox-app.facturadigital.com.mx/api/v5';
const list = (documents: object[] = []) => Response.json({ code: 200, documents });
const recoveredRow = { uuid, folio: input.Folio, serie: input.Serie, emisor_rfc: input.Issuer.Rfc, estado_cfdi: '1' };

it('envía la ficha y las partidas revisadas en un formulario y coteja el XML del sandbox', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(list())
    .mockResolvedValueOnce(Response.json({ code: 200, cfdi: { UUID: uuid, XmlBase64: Buffer.from(xml).toString('base64') } }));
  await expect(new FacturaDigitalSandbox('qa-key', input.Issuer.Rfc, fetcher).issue(payload)).resolves.toMatchObject({
    uuid, id: uuid, xml: Buffer.from(xml), recovered: false,
  });
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([base + '/invoice/listbydaterange', base + '/invoice/create']);
  const post = fetcher.mock.calls[1]?.[1];
  expect(post).toMatchObject({ method: 'POST', redirect: 'error',
    headers: { 'X-Api-Key': 'qa-key', 'Content-Type': 'application/x-www-form-urlencoded' } });
  const body = JSON.parse((post?.body as URLSearchParams).get('json')!);
  expect(body).toMatchObject({
    Fecha: input.Date, Folio: input.Folio, LugarExpedicion: '42501', SubTotal: '100.00', Total: '104.40', Descuento: '10.00',
    Receptor: { Rfc: input.Receiver.Rfc, Nombre: input.Receiver.Name, DomicilioFiscalReceptor: '01000', UsoCFDI: 'G01' },
    Conceptos: [{ NoIdentificacion: 'QA-001', ClaveProdServ: '81112100', ClaveUnidad: 'H87' }],
    Impuestos: { TotalImpuestosTrasladados: '14.40' },
  });
});

it('recupera un folio existente y valida su XML sin volver a timbrar', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(list([recoveredRow])).mockResolvedValueOnce(new Response(xml));
  await expect(new FacturaDigitalSandbox('qa-key', input.Issuer.Rfc, fetcher).issue(payload)).resolves.toMatchObject({ uuid, recovered: true });
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    base + '/invoice/listbydaterange',
    `https://sandbox-app.facturadigital.com.mx/docs/xml/${input.Issuer.Rfc}/${uuid.toUpperCase()}`,
  ]);
});

it('distingue el saldo agotado de una discrepancia fiscal y conserva sólo el código seguro', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(list())
    .mockResolvedValueOnce(Response.json({ code: 601 }, { status: 400 }))
    .mockResolvedValueOnce(list())
    .mockResolvedValueOnce(Response.json({ code: 400, message: 'CFDI40148 - Detalle privado' }, { status: 400 }));
  const adapter = new FacturaDigitalSandbox('qa-key', input.Issuer.Rfc, fetcher);
  await expect(adapter.issue(payload)).resolves.toMatchObject({ state: 'uncertain', reason: expect.stringContaining('folios') });
  await expect(adapter.issue(payload)).resolves.toEqual({
    state: 'rejected', reason: 'Factura Digital rechazó la solicitud. CFDI40148. Revisa el código postal fiscal del cliente.',
  });
  expect(fetcher.mock.calls[1]?.[1]?.body?.toString()).toBe(fetcher.mock.calls[3]?.[1]?.body?.toString());
});

it('no acepta XML de otro emisor ni manda un intento de una cuenta distinta', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(list([recoveredRow]))
    .mockResolvedValueOnce(new Response(xml.replace('RegimenFiscal="601"', 'RegimenFiscal="603"')));
  await expect(new FacturaDigitalSandbox('qa-key', input.Issuer.Rfc, fetcher).issue(payload)).resolves.toMatchObject({ state: 'uncertain' });
  await expect(new FacturaDigitalSandbox('qa-key', 'URE180429TM6', fetcher).issue(payload)).resolves.toMatchObject({ state: 'uncertain' });
  expect(fetcher).toHaveBeenCalledTimes(2);
});
