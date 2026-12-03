import { z } from 'zod';
import type { SandboxStampResult } from '../../domain/datasources/sandbox-invoice-stamp.js';
import { sandboxIncome, verifySandboxIncomeXml } from './facturama-sandbox.js';

const origin = 'https://sandbox-app.facturadigital.com.mx';
const api = origin + '/api/v5';
const uuid = z.guid().transform(value => value.toLowerCase());
const code = z.union([z.number(), z.string().regex(/^\d{3,4}$/).transform(Number)]);
const savedRequest = z.strictObject({ provider: z.literal('factura-digital'), input: sandboxIncome });
type Income = z.infer<typeof sandboxIncome>;
const stampResponse = z.object({
  code: z.literal(200),
  ya_existia: z.boolean().optional(),
  cfdi: z.object({ UUID: uuid, XmlBase64: z.base64().min(1) }),
});
const listResponse = z.object({
  code,
  documents: z.array(z.object({
    uuid, folio: z.string(), serie: z.string(), emisor_rfc: z.string(), estado_cfdi: z.enum(['0', '1']),
  })),
});
const errorResponse = z.object({
  code, message: z.string().optional(), sat_code: z.string().optional(), errorType: z.string().optional(),
  context: z.object({ uuid }).optional(),
});

const money = (cents: number) => (cents / 100).toFixed(2);
const cents = (value: number) => Math.round(value * 100);
const amount = (value: number) => value.toFixed(6);

function createBody(input: Income) {
  const subtotal = input.Items.reduce((sum, item) => sum + cents(item.Subtotal), 0);
  const discount = input.Items.reduce((sum, item) => sum + cents(item.Discount ?? 0), 0);
  const tax = cents(input.Items.reduce((sum, item) => sum + item.Taxes[0].Total, 0));
  return new URLSearchParams({ json: JSON.stringify({
    Version: '4.0', Fecha: input.Date, Folio: input.Folio, Serie: input.Serie,
    FormaPago: input.PaymentForm, MetodoPago: input.PaymentMethod, Moneda: input.Currency,
    TipoDeComprobante: input.CfdiType, Exportacion: input.Exportation, LugarExpedicion: input.ExpeditionPlace,
    SubTotal: money(subtotal), ...(discount && { Descuento: money(discount) }), Total: money(subtotal - discount + tax),
    Emisor: { RegimenFiscal: input.Issuer.FiscalRegime },
    Receptor: {
      Rfc: input.Receiver.Rfc, Nombre: input.Receiver.Name, DomicilioFiscalReceptor: input.Receiver.TaxZipCode,
      RegimenFiscalReceptor: input.Receiver.FiscalRegime, UsoCFDI: input.Receiver.CfdiUse,
    },
    Conceptos: input.Items.map(item => ({
      ClaveProdServ: item.ProductCode, NoIdentificacion: item.IdentificationNumber, ClaveUnidad: item.UnitCode,
      Descripcion: item.Description, Cantidad: amount(item.Quantity), ValorUnitario: amount(item.UnitPrice),
      Importe: amount(item.Subtotal), ...(item.Discount && { Descuento: amount(item.Discount) }), ObjetoImp: item.TaxObject,
      Impuestos: { Traslados: [{
        Base: amount(item.Taxes[0].Base), Impuesto: '002', TipoFactor: 'Tasa', TasaOCuota: '0.160000',
        Importe: amount(item.Taxes[0].Total),
      }] },
    })),
    Impuestos: {
      TotalImpuestosTrasladados: money(tax),
      Traslados: [{ Base: money(subtotal - discount), Impuesto: '002', TipoFactor: 'Tasa', TasaOCuota: '0.160000', Importe: money(tax) }],
    },
  }) });
}

function stamped(input: Income, resultUuid: string, xml: Buffer, recovered: boolean): SandboxStampResult {
  const certifierRfc = verifySandboxIncomeXml(xml, resultUuid, input, true);
  return { id: resultUuid, uuid: resultUuid, xml, recovered, certifierRfc };
}

type Attempt = SandboxStampResult | { state: 'uncertain' | 'rejected'; reason: string };
const uncertain = (reason: string): Attempt => ({ state: 'uncertain', reason });

const receiverErrors: Record<string, string> = {
  CFDI40143: 'Revisa el RFC del cliente.',
  CFDI40144: 'Revisa el nombre fiscal del cliente.',
  CFDI40145: 'Revisa el nombre fiscal del cliente.',
  CFDI40147: 'Revisa el código postal fiscal del cliente.',
  CFDI40148: 'Revisa el código postal fiscal del cliente.',
  CFDI40157: 'Revisa el régimen fiscal del cliente.',
  CFDI40158: 'Revisa el régimen fiscal del cliente.',
  CFDI40161: 'Revisa el Uso de CFDI de la factura.',
};

export class FacturaDigitalSandbox {
  constructor(
    private readonly apiKey: string,
    private readonly issuerRfc: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  private get(path: string, headers: Record<string, string> = {}) {
    return this.fetcher(api + path, {
      redirect: 'error', signal: AbortSignal.timeout(12_000),
      headers: { 'X-Api-Key': this.apiKey, Accept: 'application/json', ...headers },
    });
  }

  private async recover(input: Income, resultUuid: string) {
    const path = `/docs/xml/${encodeURIComponent(input.Issuer.Rfc)}/${resultUuid.toUpperCase()}`;
    const response = await this.fetcher(origin + path, {
      redirect: 'error', signal: AbortSignal.timeout(12_000), headers: { Accept: 'application/xml' },
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error('Factura Digital no entregó el XML del folio recuperado.');
    }
    return stamped(input, resultUuid, Buffer.from(await response.arrayBuffer()), true);
  }

  async issue(payload: unknown): Promise<Attempt> {
    const parsed = savedRequest.safeParse(payload);
    if (!parsed.success) return uncertain('La solicitud de Factura Digital guardada no se pudo leer.');
    const { input } = parsed.data;
    if (input.Issuer.Rfc !== this.issuerRfc) return uncertain('El intento está asociado al emisor de prueba original.');
    try {
      const date = input.Date.slice(0, 10);
      const list = await this.get('/invoice/listbydaterange', { Type: 'I', Datefrom: date, Dateto: date, Documentorigin: 'issued' });
      const result = listResponse.safeParse(await list.json().catch(() => null));
      if (!list.ok || !result.success || result.data.code !== 200) {
        return uncertain('Factura Digital no pudo confirmar si el folio existe. Revisa la conexión y la llave del sandbox.');
      }
      const matches = result.data.documents.filter(row => row.serie === input.Serie && row.folio === input.Folio
        && row.emisor_rfc === input.Issuer.Rfc);
      if (matches.length > 1) return uncertain('Factura Digital devolvió más de un CFDI para el folio guardado.');
      const existing = matches[0];
      if (existing) {
        return existing.estado_cfdi === '1' ? await this.recover(input, existing.uuid)
          : { state: 'rejected', reason: 'El folio recuperado en Factura Digital está cancelado.' };
      }

      const response = await this.fetcher(api + '/invoice/create', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(145_000),
        headers: { 'X-Api-Key': this.apiKey, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: createBody(input),
      });
      const body: unknown = await response.json().catch(() => null);
      if (response.ok) {
        const { cfdi, ya_existia } = stampResponse.parse(body);
        return stamped(input, cfdi.UUID, Buffer.from(cfdi.XmlBase64, 'base64'), ya_existia === true);
      }
      if (response.status === 400) {
        const error = errorResponse.safeParse(body);
        if (error.success) {
          const { code, errorType, context, sat_code, message } = error.data;
          if (errorType === 'timbre_previo' && context) return await this.recover(input, context.uuid);
          if (code === 601) return uncertain('Factura Digital Sandbox no tiene folios de timbrado disponibles.');
          if (code === 602) return uncertain('La cuenta de Factura Digital Sandbox requiere un CSD de prueba activo.');
          if (code === 501) return uncertain('Revisa la llave de Factura Digital Sandbox.');
          const satCode = /^CFDI\d{5}$/.test(sat_code ?? '') ? sat_code : /^CFDI\d{5}\b/.exec(message ?? '')?.[0];
          if (code === 702 || satCode) {
            const detail = satCode ? `${satCode}. ${receiverErrors[satCode] ?? 'Revisa los datos de la factura.'}`
              : 'Revisa los campos requeridos del comprobante.';
            return { state: 'rejected', reason: `Factura Digital rechazó la solicitud. ${detail}` };
          }
        }
      }
    } catch {
      // A lost or inconsistent response can follow a successful stamp. A new attempt looks up the original folio.
    }
    return uncertain('Factura Digital no confirmó el resultado. Al reintentar se consultará primero el folio guardado.');
  }
}
