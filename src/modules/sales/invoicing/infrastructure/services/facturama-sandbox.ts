import { createPrivateKey, X509Certificate } from 'node:crypto';
import { SaxesParser } from 'saxes';
import { z } from 'zod';
import { fiscalUuid } from '../../../../../shared/infrastructure/datasources/omnis-history/archive-fiscal-xml.js';

const sandbox = 'https://apisandbox.facturama.mx';
const cfdiV4 = '/api-lite/4/cfdis';
const cfdiDetail = '/api-lite/cfdis';
const csdPath = '/api-lite/csds';
const rfc = z.string().regex(/^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$/);
const date = z.iso.datetime({ local: true, precision: 0 }).regex(/^[0-9-]+T[0-9:]+$/);
const amount = z.number().nonnegative();
const providerId = z.string().max(100).regex(/^[a-z0-9_-]+$/i);
const uuid = z.guid().transform(value => value.toLowerCase());
const base64 = z.base64().min(1);

export const facturamaSandboxIssuerRfc = 'EKU9003173C9';
const fiscalParty = z.strictObject({
  Rfc: rfc,
  Name: z.string().trim().min(1),
  FiscalRegime: z.string().regex(/^\d{3}$/),
});
export const sandboxIncome = z.strictObject({
  NameId: z.literal('1'),
  CfdiType: z.literal('I'),
  Currency: z.literal('MXN'),
  Date: date,
  Folio: z.string().regex(/^[A-Z0-9]{1,40}$/),
  Serie: z.string().regex(/^[A-Z0-9]{1,25}$/),
  ExpeditionPlace: z.string().regex(/^\d{5}$/),
  Exportation: z.literal('01'),
  PaymentMethod: z.enum(['PUE', 'PPD']),
  PaymentForm: z.string().regex(/^\d{2}$/),
  Issuer: fiscalParty.partial({ Name: true }),
  Receiver: fiscalParty.extend({ CfdiUse: z.string().regex(/^[A-Z]{1,2}\d{2}$/), TaxZipCode: z.string().regex(/^\d{5}$/) }),
  Items: z.array(z.strictObject({
    ProductCode: z.string().regex(/^\d{8}$/),
    IdentificationNumber: z.string().trim().min(1).max(100).optional(),
    Description: z.string().trim().min(1),
    UnitCode: z.string().regex(/^[A-Z0-9]{1,3}$/),
    Quantity: z.number().positive(),
    UnitPrice: amount,
    Subtotal: amount,
    Discount: amount.optional(),
    TaxObject: z.literal('02'),
    Taxes: z.tuple([z.strictObject({
      Name: z.literal('IVA'), Rate: z.literal(0.16), Base: amount, Total: amount, IsRetention: z.literal(false),
    })]),
    Total: amount,
  })).min(1),
});
export const facturamaIncome = sandboxIncome.extend({
  Issuer: fiscalParty.extend({ Rfc: z.literal(facturamaSandboxIssuerRfc) }),
});
export type FacturamaIncome = z.infer<typeof facturamaIncome>;
type SandboxIncome = z.infer<typeof sandboxIncome>;

const status = z.enum(['active', 'pending', 'cancel', 'canceled'])
  .transform(value => value === 'cancel' ? 'canceled' : value);
const results = z.array(z.object({ Id: providerId, Uuid: uuid, Folio: z.string(), Status: status }));
const stampResponse = z.object({ Id: providerId, XmlBase64: base64, TaxStamp: z.object({ Uuid: uuid }) });
const xmlResponse = z.object({ Uuid: uuid, XmlBase64: base64 });
const cancelResponse = z.object({ Status: status, Uuid: uuid, AcuseXmlBase64: base64.nullish() });

export class FacturamaSandboxError extends Error {
  constructor(
    message: string,
    readonly httpStatus?: number,
    readonly uncertain = false,
    readonly rejectionReason?: string,
  ) { super(message); }
}

const xmlText = (value: string | undefined) => value?.trim().replace(/\s+/g, ' ');
function numberMatches(value: string | undefined, expected: number, digits = 6) {
  return value !== undefined && /^\d+(\.\d+)?$/.test(value) &&
    Math.abs(Number(value) - expected) < 10 ** -digits / 2;
}

type XmlField = (name: string) => string | undefined;
type CfdiItem = SandboxIncome['Items'][number];
function matchesConcept(field: XmlField, item: CfdiItem) {
  return field('ClaveProdServ') === item.ProductCode && field('NoIdentificacion') === item.IdentificationNumber
    && field('ClaveUnidad') === item.UnitCode && xmlText(field('Descripcion')) === xmlText(item.Description)
    && field('ObjetoImp') === item.TaxObject && numberMatches(field('Cantidad'), item.Quantity)
    && numberMatches(field('ValorUnitario'), item.UnitPrice) && numberMatches(field('Importe'), item.Subtotal)
    && numberMatches(field('Descuento') ?? '0', item.Discount ?? 0);
}

function matchesVat(field: XmlField, expected: CfdiItem['Taxes'][0]) {
  return field('Impuesto') === '002' && field('TipoFactor') === 'Tasa'
    && numberMatches(field('TasaOCuota'), expected.Rate)
    && numberMatches(field('Importe'), expected.Total) && numberMatches(field('Base'), expected.Base);
}

function rejectionReason(error: unknown) {
  const failure = z.object({
    Message: z.string().optional(),
    MessageDetail: z.string().optional(),
    ModelState: z.record(z.string(), z.array(z.string())).optional(),
  }).safeParse(error);
  if (!failure.success) return undefined;
  const { Message, MessageDetail, ModelState } = failure.data;
  const text = [Message, MessageDetail, ...Object.keys(ModelState ?? {}), ...Object.values(ModelState ?? {}).flat()].join(' ');
  const fields: [RegExp, string][] = [
    [/Receiver\.Rfc\b|RFC (?:del receptor|del cliente)/i, 'Revisa el RFC del cliente.'],
    [/Receiver\.Name\b|nombre (?:del receptor|del cliente)/i, 'Revisa el nombre o la razón social del cliente.'],
    [/TaxZipCode|DomicilioFiscalReceptor|código postal (?:fiscal )?(?:del receptor|del cliente)/i, 'Revisa el código postal fiscal del cliente.'],
    [/FiscalRegime|RegimenFiscalReceptor|régimen fiscal del receptor/i, 'Revisa el régimen fiscal del cliente.'],
    [/CfdiUse|UsoCFDI|uso (?:de |del )?CFDI/i, 'Revisa el Uso de CFDI de la factura.'],
    [/ProductCode|ClaveProdServ|UnitCode|ClaveUnidad/i, 'Revisa las claves SAT de producto y unidad de las partidas.'],
  ];
  const reason = fields.find(([pattern]) => pattern.test(text))?.[1];
  return reason ? `Facturama rechazó la solicitud. ${reason}` : undefined;
}

export function verifySandboxIncomeXml(xml: Buffer, expectedUuid: string, input: SandboxIncome, checkIssuerDetails = false) {
  if (fiscalUuid(xml) !== expectedUuid) throw new FacturamaSandboxError('El XML y el UUID devueltos por el proveedor no coinciden.');
  const namespace = 'http://www.sat.gob.mx/cfd/4';
  const parser = new SaxesParser({ xmlns: true });
  const path: string[] = [];
  // Las solicitudes archivadas anteriores al piloto pueden carecer de NoIdentificacion.
  const reviewed = input.Items.some(item => item.IdentificationNumber !== undefined);
  let conceptCount = 0;
  let taxCount = 0;
  let conceptsMatch = true;
  let headerMatches = false;
  let issuerMatches = false;
  let receiverMatches = false;
  let certifierRfc: string | null = null;
  const total = Math.round(input.Items.reduce((sum, item) => sum + item.Total, 0) * 100);
  const encoding = xml[0] === 255 && xml[1] === 254 ? 'utf-16le' : xml[0] === 254 && xml[1] === 255 ? 'utf-16be' : 'utf-8';
  parser.on('opentag', tag => {
    path.push(tag.uri === namespace ? tag.local : '');
    const depth = path.length;
    if (depth === 3 && tag.local === 'TimbreFiscalDigital' && tag.uri === 'http://www.sat.gob.mx/TimbreFiscalDigital') {
      certifierRfc = tag.attributes.RfcProvCertif?.value ?? null;
    }
    if (tag.uri !== namespace) return;
    const field = (name: string) => tag.attributes[name]?.value;
    if (depth === 1 && tag.local === 'Comprobante') {
      headerMatches = field('Version') === '4.0' && field('Folio') === input.Folio && field('Serie') === input.Serie
        && field('Fecha') === input.Date && field('TipoDeComprobante') === input.CfdiType && field('Moneda') === input.Currency
        && field('MetodoPago') === input.PaymentMethod && field('FormaPago') === input.PaymentForm
        && numberMatches(field('Total'), total / 100, 2);
      if (reviewed) {
        const subtotal = input.Items.reduce((sum, item) => sum + item.Subtotal, 0);
        const discount = input.Items.reduce((sum, item) => sum + (item.Discount ?? 0), 0);
        headerMatches &&= numberMatches(field('SubTotal'), subtotal, 2) && numberMatches(field('Descuento') ?? '0', discount, 2);
      }
    }
    if (checkIssuerDetails && depth === 1 && tag.local === 'Comprobante') {
      headerMatches &&= field('LugarExpedicion') === input.ExpeditionPlace && field('Exportacion') === input.Exportation;
    }
    if (depth === 2 && tag.local === 'Emisor') {
      issuerMatches = field('Rfc') === input.Issuer.Rfc
        && (!checkIssuerDetails || field('RegimenFiscal') === input.Issuer.FiscalRegime);
    }
    if (depth === 2 && tag.local === 'Receptor') {
      receiverMatches = field('Rfc') === input.Receiver.Rfc && (!reviewed || (
        xmlText(field('Nombre')) === xmlText(input.Receiver.Name)
        && field('DomicilioFiscalReceptor') === input.Receiver.TaxZipCode
        && field('RegimenFiscalReceptor') === input.Receiver.FiscalRegime && field('UsoCFDI') === input.Receiver.CfdiUse
      ));
    }
    if (!reviewed) return;
    const location = path.join('/');
    if (location === 'Comprobante/Conceptos/Concepto') {
      const item = input.Items[conceptCount++];
      taxCount = 0;
      conceptsMatch &&= Boolean(item && matchesConcept(field, item));
    }
    if (location === 'Comprobante/Conceptos/Concepto/Impuestos/Traslados/Traslado') {
      const tax = input.Items[conceptCount - 1]?.Taxes[taxCount++];
      conceptsMatch &&= Boolean(tax && matchesVat(field, tax));
    }
    if (location === 'Comprobante/Conceptos/Concepto/Impuestos/Retenciones/Retencion') conceptsMatch = false;
  });
  parser.on('closetag', () => {
    if (reviewed && path.join('/') === 'Comprobante/Conceptos/Concepto') {
      conceptsMatch &&= taxCount === input.Items[conceptCount - 1]?.Taxes.length;
    }
    path.pop();
  });
  parser.write(new TextDecoder(encoding, { fatal: true }).decode(xml)).close();
  if (!headerMatches || !issuerMatches || !receiverMatches || (reviewed && (!conceptsMatch || conceptCount !== input.Items.length))) {
    throw new FacturamaSandboxError('El CFDI devuelto no corresponde a la solicitud guardada.');
  }
  return certifierRfc;
}

function acknowledgmentMatches(bytes: Buffer, expectedUuid: string) {
  const parser = new SaxesParser({ xmlns: true });
  const path: string[] = [];
  let matched = false;
  let folio = '';
  const isUuid = () => path.length === 3 && path[0] === 'Acuse' && path[1] === 'Folios' && path[2] === 'UUID';
  parser.on('doctype', () => { throw new Error('El acuse contiene un DOCTYPE.'); });
  parser.on('opentag', tag => {
    path.push(tag.local);
    if (path.length === 2 && path[0] === 'Acuse' && tag.local === 'Folios') {
      matched ||= tag.attributes.UUID?.value.trim().toLowerCase() === expectedUuid;
    }
    if (isUuid()) folio = '';
  });
  parser.on('text', value => { if (isUuid()) folio += value; });
  parser.on('closetag', () => {
    if (isUuid()) matched ||= folio.trim().toLowerCase() === expectedUuid;
    path.pop();
  });
  try {
    parser.write(new TextDecoder('utf-8', { fatal: true }).decode(bytes)).close();
    return matched;
  } catch {
    return false;
  }
}

export class FacturamaSandbox {
  private readonly authorization: string;

  constructor(user: string, password: string, private readonly fetcher: typeof fetch = fetch) {
    if (!user || !password || user.includes(':')) throw new FacturamaSandboxError('Configura las credenciales locales del sandbox de Facturama.');
    this.authorization = 'Basic ' + Buffer.from(user + ':' + password, 'utf8').toString('base64');
  }

  private async request(path: string, method: 'GET' | 'POST' | 'DELETE', operation: string, body?: object) {
    let response: Response;
    try {
      response = await this.fetcher(sandbox + path, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
        headers: {
          Authorization: this.authorization,
          Accept: 'application/json, application/octet-stream',
          ...(body && { 'Content-Type': 'application/json' }),
        },
        ...(body && { body: JSON.stringify(body) }),
      });
    } catch {
      throw new FacturamaSandboxError(`Facturama no completó la comunicación durante ${operation}.`, undefined, true);
    }
    if (!response.ok) {
      const reason = method === 'POST' && path === cfdiV4 && response.status === 400
        ? rejectionReason(await response.json().catch(() => null)) : undefined;
      if (!response.bodyUsed) await response.body?.cancel().catch(() => {});
      const uncertain = response.status >= 500 || [408, 409, 429].includes(response.status);
      throw new FacturamaSandboxError(`Facturama respondió HTTP ${response.status} durante ${operation}.`, response.status, uncertain, reason);
    }
    return response;
  }

  private async json<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
    const parsed = schema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new FacturamaSandboxError('Facturama devolvió una respuesta con formato inesperado.', response.status, true);
    return parsed.data;
  }

  private list(folio: string) {
    const params = new URLSearchParams({ type: 'issuedLite', page: '0', status: 'all', folio, rfcIssuer: facturamaSandboxIssuerRfc });
    return this.request('/cfdi?' + params, 'GET', 'la consulta de folios').then(response => this.json(response, results));
  }

  async checkCredentials() { await this.list('0'); }

  private async downloadXml(id: string, expectedUuid: string) {
    const response = await this.request(`${cfdiV4}/xml/${id}`, 'GET', 'la descarga del CFDI');
    // The API reference describes a file. Sandbox returns JSON with Base64.
    if (!response.headers.get('content-type')?.startsWith('application/json')) return Buffer.from(await response.arrayBuffer());
    const result = await this.json(response, xmlResponse);
    if (result.Uuid !== expectedUuid) {
      throw new FacturamaSandboxError('La descarga devolvió un UUID distinto al folio consultado.');
    }
    return Buffer.from(result.XmlBase64, 'base64');
  }

  async lookup(input: FacturamaIncome) {
    const matches = await this.list(input.Folio);
    if (!matches.length) return null;
    const match = matches[0]!;
    if (matches.length !== 1 || match.Folio !== input.Folio) {
      throw new FacturamaSandboxError('La consulta por folio de Facturama devolvió un resultado ambiguo.');
    }
    const xml = await this.downloadXml(match.Id, match.Uuid);
    const certifierRfc = verifySandboxIncomeXml(xml, match.Uuid, input);
    return { id: match.Id, uuid: match.Uuid, status: match.Status, xml, certifierRfc };
  }

  async issue(input: unknown) {
    const body = facturamaIncome.parse(input);
    const existing = await this.lookup(body);
    if (existing) return { ...existing, recovered: true };

    try {
      const response = await this.request(cfdiV4, 'POST', 'el timbrado', body);
      const result = await this.json(response, stampResponse);
      const xml = Buffer.from(result.XmlBase64, 'base64');
      const certifierRfc = verifySandboxIncomeXml(xml, result.TaxStamp.Uuid, body);
      return { id: result.Id, uuid: result.TaxStamp.Uuid, status: 'active' as const, xml, certifierRfc, recovered: false };
    } catch (error) {
      if (!(error instanceof FacturamaSandboxError) || (!error.uncertain && error.httpStatus !== 400)) throw error;
      // Facturama can finish the stamp even when the HTTP response is lost.
      const recovered = await this.lookup(body);
      if (recovered) return { ...recovered, recovered: true };
      throw error;
    }
  }

  async cancel(input: FacturamaIncome) {
    const match = await this.lookup(input);
    if (!match) throw new FacturamaSandboxError('No se encontró un CFDI de prueba para cancelar con ese folio.');
    if (match.status === 'pending') return { uuid: match.uuid, status: match.status, acknowledgment: null };
    if (match.status === 'canceled') {
      return { uuid: match.uuid, status: match.status, acknowledgment: await this.downloadAcknowledgment(match.id) };
    }
    const response = await this.request(`${cfdiDetail}/${match.id}?motive=02`, 'DELETE', 'la cancelación');
    const result = await this.json(response, cancelResponse);
    if (result.Uuid !== match.uuid) throw new FacturamaSandboxError('La cancelación devolvió un UUID distinto al solicitado.');
    if (result.AcuseXmlBase64) {
      const bytes = Buffer.from(result.AcuseXmlBase64, 'base64');
      const acknowledgment = { format: 'xml' as const, bytes, uuidMatches: acknowledgmentMatches(bytes, match.uuid) };
      return { uuid: result.Uuid, status: result.Status, acknowledgment };
    }
    const acknowledgment = result.Status === 'canceled' ? await this.downloadAcknowledgment(match.id) : null;
    return { uuid: result.Uuid, status: result.Status, acknowledgment };
  }

  private async downloadAcknowledgment(id: string) {
    const response = await this.request(`/acuse/pdf/issuedLite/${id}`, 'GET', 'la descarga del acuse');
    const result = await this.json(response, z.object({ Content: base64 }));
    return { format: 'pdf' as const, bytes: Buffer.from(result.Content, 'base64'), uuidMatches: null };
  }

  async registerTestCsd(certificate: Buffer, privateKey: Buffer, password: string) {
    const x509 = new X509Certificate(certificate);
    const key = createPrivateKey({ key: privateKey, format: 'der', type: 'pkcs8', passphrase: password });
    if (!x509.subject.includes(facturamaSandboxIssuerRfc) || !x509.checkPrivateKey(key)
      || !(Date.parse(x509.validFrom) <= Date.now() && Date.now() <= Date.parse(x509.validTo))) {
      throw new FacturamaSandboxError('Se requiere el par .cer y .key de prueba vigente de Facturama para EKU9003173C9.');
    }
    // POST registers the test issuer. Existing issuers are left intact.
    const current = await this.request(`${csdPath}/${facturamaSandboxIssuerRfc}`, 'GET', 'la consulta del CSD')
      .catch((error: unknown) => {
        if (error instanceof FacturamaSandboxError && error.httpStatus === 404) return null;
        throw error;
      });
    if (current) {
      const registered = await this.json(current, z.object({ Certificate: z.string().nullish() }).nullable());
      if (registered?.Certificate) return false;
    }
    const response = await this.request(csdPath, 'POST', 'el registro del CSD de prueba', {
      Rfc: facturamaSandboxIssuerRfc,
      Certificate: certificate.toString('base64'),
      PrivateKey: privateKey.toString('base64'),
      PrivateKeyPassword: password,
    });
    await response.body?.cancel().catch(() => {});
    return true;
  }
}
