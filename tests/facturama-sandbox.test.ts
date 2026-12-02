import { describe, expect, it, vi } from 'vitest';
import {
  FacturamaSandbox, type FacturamaIncome,
} from '../src/modules/sales/invoicing/infrastructure/services/facturama-sandbox.js';

const invoice: FacturamaIncome = {
  NameId: '1', CfdiType: 'I', Currency: 'MXN', Date: '2026-12-02T11:24:05',
  Folio: '100001', Serie: 'QA', ExpeditionPlace: '42501', Exportation: '01',
  PaymentMethod: 'PUE', PaymentForm: '03',
  Issuer: { Rfc: 'EKU9003173C9', Name: 'ESCUELA KEMPER URGATE', FiscalRegime: '601' },
  Receiver: {
    Rfc: 'URE180429TM6', CfdiUse: 'G01', Name: 'UNIVERSIDAD ROBOTICA ESPAÑOLA', FiscalRegime: '601', TaxZipCode: '86991',
  },
  Items: [{
    ProductCode: '81112100', Description: 'Servicio local de prueba', UnitCode: 'E48',
    Quantity: 1, UnitPrice: 100, Subtotal: 100, TaxObject: '02',
    Taxes: [{ Name: 'IVA', Rate: 0.16, Base: 100, Total: 16, IsRetention: false }], Total: 116,
  }],
};
const uuid = '0011aa22-bb33-4cc4-8dd5-ee667788ff90';
const id = 'cfdi-id-QA';
const xml = `<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0"
    Folio="${invoice.Folio}" Serie="${invoice.Serie}" Fecha="${invoice.Date}" TipoDeComprobante="I" Moneda="MXN"
    MetodoPago="PUE" FormaPago="03" Total="116.00"><cfdi:Emisor Rfc="EKU9003173C9"/><cfdi:Receptor Rfc="URE180429TM6"/>
    <cfdi:Complemento><tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" UUID="${uuid}" RfcProvCertif="SPR190613I52"/>
    </cfdi:Complemento></cfdi:Comprobante>`;
const stamp = { Id: id, TaxStamp: { Uuid: uuid }, XmlBase64: Buffer.from(xml).toString('base64') };
const found = { Id: id, Uuid: uuid.toUpperCase(), Folio: invoice.Folio, Status: 'active' };
const json = (body: unknown, status = 200) => Response.json(body, { status });
const download = (body = xml) => new Response(body, { headers: { 'Content-Type': 'application/octet-stream' } });

function setup() {
  const transport = vi.fn<typeof fetch>();
  return { transport, provider: new FacturamaSandbox('sandbox-user', 'password-for-test', transport) };
}

describe('Facturama Multiemisor en sandbox', () => {
  it('emite con folio y fecha fijos, y usa el XML existente para repetir la solicitud', async () => {
    const { transport, provider } = setup();
    transport.mockResolvedValueOnce(json([])).mockResolvedValueOnce(json(stamp, 201))
      .mockResolvedValueOnce(json([found])).mockResolvedValueOnce(json({ Uuid: found.Uuid, XmlBase64: stamp.XmlBase64 }));
    const first = await provider.issue(invoice);
    const second = await provider.issue(invoice);
    expect(first).toMatchObject({ id, uuid, status: 'active', xml: Buffer.from(xml), certifierRfc: 'SPR190613I52', recovered: false });
    expect(second).toEqual({ ...first, recovered: true });

    const [search, send, retry, file] = transport.mock.calls;
    expect(search?.[0]).toBe('https://apisandbox.facturama.mx/cfdi?type=issuedLite&page=0&status=all&folio=100001&rfcIssuer=EKU9003173C9');
    expect(retry?.[0]).toBe(search?.[0]);
    expect(send).toMatchObject([
      'https://apisandbox.facturama.mx/api-lite/4/cfdis',
      { method: 'POST', redirect: 'error', headers: { Authorization: 'Basic ' + Buffer.from('sandbox-user:password-for-test').toString('base64') } },
    ]);
    expect(JSON.parse(String(send?.[1]?.body))).toEqual(invoice);
    expect(file?.[0]).toBe('https://apisandbox.facturama.mx/api-lite/4/cfdis/xml/' + id);
  });

  it('recupera el CFDI al perderse la respuesta del POST', async () => {
    const { transport, provider } = setup();
    transport.mockResolvedValueOnce(json([])).mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(json([found])).mockResolvedValueOnce(download());
    await expect(provider.issue(invoice)).resolves.toMatchObject({ uuid, recovered: true });
    expect(transport.mock.calls.map(([, options]) => options?.method)).toEqual(['GET', 'POST', 'GET', 'GET']);
  });

  it('deja la emisión en duda si el PAC sigue sin mostrar el CFDI tras un fallo', async () => {
    const { transport, provider } = setup();
    transport.mockResolvedValueOnce(json([])).mockResolvedValueOnce(json({}, 503)).mockResolvedValueOnce(json([]));
    await expect(provider.issue(invoice)).rejects.toMatchObject({ httpStatus: 503, uncertain: true });
    expect(transport.mock.calls.map(([, options]) => options?.method)).toEqual(['GET', 'POST', 'GET']);
  });

  it('bloquea el alta cuando el folio recuperado pertenece a otra operación', async () => {
    const { transport, provider } = setup();
    transport.mockResolvedValueOnce(json([found])).mockResolvedValueOnce(download(xml.replace('116.00', '117.00')));
    await expect(provider.issue(invoice)).rejects.toThrow('no corresponde');
    expect(transport.mock.calls.map(([, options]) => options?.method)).toEqual(['GET', 'GET']);
  });

  it.each([
    ['original', true],
    ['otro receptor', false],
    ['otra partida', false],
    ['otro impuesto', false],
  ])('comprueba receptor y concepto del XML con revisión: %s', async (change, accepted) => {
    const { transport, provider } = setup();
    const reviewed = { ...invoice, Items: [{ ...invoice.Items[0]!, IdentificationNumber: 'QA-001' }] };
    let signed = xml.replace('Total="116.00">', 'SubTotal="100.00" Total="116.00">')
      .replace('<cfdi:Receptor Rfc="URE180429TM6"/>',
        '<cfdi:Receptor Rfc="URE180429TM6" Nombre="UNIVERSIDAD ROBOTICA ESPAÑOLA" DomicilioFiscalReceptor="86991" RegimenFiscalReceptor="601" UsoCFDI="G01"/>')
      .replace('<cfdi:Complemento>', `<cfdi:Conceptos><cfdi:Concepto ClaveProdServ="81112100" NoIdentificacion="QA-001"
        ClaveUnidad="E48" Descripcion="Servicio local de prueba" ObjetoImp="02" Cantidad="1" ValorUnitario="100.00" Importe="100.00">
        <cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Base="100" Importe="16"/>
        </cfdi:Traslados></cfdi:Impuestos></cfdi:Concepto></cfdi:Conceptos><cfdi:Complemento>`);
    if (change === 'otro receptor') signed = signed.replace('86991', '42501');
    if (change === 'otra partida') signed = signed.replace('QA-001', 'QA-002');
    if (change === 'otro impuesto') signed = signed.replace('Importe="16"', 'Importe="15"');
    transport.mockResolvedValueOnce(json([])).mockResolvedValueOnce(json({ ...stamp, XmlBase64: Buffer.from(signed).toString('base64') }));
    const result = provider.issue(reviewed);
    if (accepted) await expect(result).resolves.toMatchObject({ uuid, recovered: false });
    else await expect(result).rejects.toThrow('no corresponde');
  });

  it('muestra el campo rechazado por el PAC sin copiar los datos del proveedor', async () => {
    const { transport, provider } = setup();
    transport.mockResolvedValueOnce(json([])).mockResolvedValueOnce(json({
      ModelState: { 'cfdi.Receiver.TaxZipCode': ['Código postal de un cliente'] },
    }, 400)).mockResolvedValueOnce(json([]));
    await expect(provider.issue(invoice)).rejects.toMatchObject({
      httpStatus: 400, rejectionReason: 'Facturama rechazó la solicitud. Revisa el código postal fiscal del cliente.',
    });
  });

  it('rechaza un UUID diferente en la envoltura JSON de descarga', async () => {
    const { transport, provider } = setup();
    transport.mockResolvedValueOnce(json([found])).mockResolvedValueOnce(json({
      Uuid: '0011aa22-bb33-4cc4-8dd5-ee667788ff91', XmlBase64: stamp.XmlBase64,
    }));
    await expect(provider.issue(invoice)).rejects.toThrow('distinto al folio consultado');
    expect(transport.mock.calls.map(([, options]) => options?.method)).toEqual(['GET', 'GET']);
  });

  it('falla con 401 durante la consulta sin exponer el cuerpo ni enviar el CFDI', async () => {
    const { transport, provider } = setup();
    transport.mockResolvedValueOnce(json({ detail: 'credencial confidencial' }, 401));
    await expect(provider.issue(invoice)).rejects.toMatchObject({
      message: 'Facturama respondió HTTP 401 durante la consulta de folios.', httpStatus: 401, uncertain: false,
    });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('conserva el acuse XML y recupera el PDF de un folio ya cancelado sin enviar dos bajas', async () => {
    const { transport, provider } = setup();
    const ack = Buffer.from(`<Acuse><Folios><UUID>${uuid.toUpperCase()}</UUID></Folios></Acuse>`);
    const pdf = Buffer.from('%PDF-1.7');
    transport.mockResolvedValueOnce(json([found])).mockResolvedValueOnce(download())
      .mockResolvedValueOnce(json({ Status: 'canceled', Uuid: uuid, AcuseXmlBase64: ack.toString('base64') }))
      .mockResolvedValueOnce(json([{ ...found, Status: 'cancel' }])).mockResolvedValueOnce(download())
      .mockResolvedValueOnce(json({ Content: pdf.toString('base64') }));
    await expect(provider.cancel(invoice)).resolves.toEqual({
      uuid, status: 'canceled', acknowledgment: { format: 'xml', bytes: ack, uuidMatches: true },
    });
    await expect(provider.cancel(invoice)).resolves.toEqual({
      uuid, status: 'canceled', acknowledgment: { format: 'pdf', bytes: pdf, uuidMatches: null },
    });
    expect(transport.mock.calls.filter(([, options]) => options?.method === 'DELETE').map(([url]) => url))
      .toEqual(['https://apisandbox.facturama.mx/api-lite/cfdis/' + id + '?motive=02']);
  });

  it('conserva el acuse genérico del sandbox con el UUID marcado como discrepante', async () => {
    const { transport, provider } = setup();
    const ack = Buffer.from('<Acuse><Folios><UUID>0088B8E0-00DE-43D7-A590-8328B803839F</UUID></Folios></Acuse>');
    transport.mockResolvedValueOnce(json([found])).mockResolvedValueOnce(download())
      .mockResolvedValueOnce(json({ Status: 'canceled', Uuid: uuid, AcuseXmlBase64: ack.toString('base64') }));
    await expect(provider.cancel(invoice)).resolves.toEqual({
      uuid, status: 'canceled', acknowledgment: { format: 'xml', bytes: ack, uuidMatches: false },
    });
  });

  it('mantiene una cancelación pendiente y consulta su estado en vez de enviarla de nuevo', async () => {
    const { transport, provider } = setup();
    transport.mockResolvedValueOnce(json([{ ...found, Status: 'pending' }])).mockResolvedValueOnce(download());
    await expect(provider.cancel(invoice)).resolves.toEqual({ uuid, status: 'pending', acknowledgment: null });
    expect(transport.mock.calls.map(([, options]) => options?.method)).toEqual(['GET', 'GET']);
  });
});
