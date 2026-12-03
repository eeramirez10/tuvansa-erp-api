import { createHash } from 'node:crypto';
import { readHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import { readEffectiveClientFiscal } from '../../../../accounts-receivable/clients/infrastructure/datasources/effective-client-fiscal.js';
import type { SandboxStampDraft, SandboxStampProvider } from '../../domain/datasources/sandbox-invoice-stamp.js';
import { invoiceFolioParts, type InvoiceProps } from '../../domain/entities/invoice.js';
import { facturamaIncome, facturamaSandboxIssuerRfc, sandboxIncome, type FacturamaIncome } from '../services/facturama-sandbox.js';
import { compatibleCfdiUses, validPostalCode, validProductCode, validReceiverRfc, validUnitCode } from '../services/sat-invoice-catalog.js';

const mexicoClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Mexico_City', dateStyle: 'short', timeStyle: 'medium',
});
const cents = (value: number) => Math.round(value * 100);
const decimals = (value: number) => Number(value.toFixed(6));
const normalize = (value: string | null | undefined) => (value ?? '').trim().replace(/\s+/g, ' ');
const fiscalText = (value: string, maximum: number) =>
  value.length > 0 && value.length <= maximum && !/[|\p{Cc}\uFFFE\uFFFF]/u.test(value);

async function receiverFor(invoice: InvoiceProps, day: string) {
  const fiscal = await readEffectiveClientFiscal(invoice.customer.id);
  if (!fiscal?.active) return { reason: 'El cliente de la factura está bloqueado, dado de baja o no está disponible.' };
  const { taxId, name, postalCode, fiscalRegime } = fiscal.values;
  if (!validReceiverRfc(taxId)) return { reason: 'Corrige el RFC del cliente en su ficha. La prueba requiere un RFC mexicano específico y con formato válido.' };
  if (!fiscalText(name, 254)) return { reason: 'Corrige el nombre o razón social fiscal en la ficha del cliente.' };
  if (!validPostalCode(postalCode, day)) return { reason: 'Captura en la ficha del cliente un código postal fiscal de cinco dígitos vigente.' };
  const cfdiUses = compatibleCfdiUses(taxId, fiscalRegime, day);
  if (!cfdiUses?.length) return { reason: 'Revisa el régimen fiscal del cliente. Debe estar registrado y ser compatible con su tipo de persona.' };
  return { receiver: { taxId, name, postalCode, fiscalRegime }, cfdiUses };
}

async function itemsFor(invoice: InvoiceProps, day: string) {
  const ids = [...new Set(invoice.lines.map(line => line.productId))];
  // Derivada. Batch lookup of the fiscal codes for the exact products in the invoice.
  const products = await readHistory<{ id: string; product: string | null; unit: string | null }>(
    `SELECT i.ISEQ AS id, TRIM(i.ICODSAT) AS product, TRIM(u.UCODSAT) AS unit
     FROM FINV i LEFT JOIN FUNIDAD u ON u.USEQ=i.USEQ WHERE i.ISEQ IN (${ids.map(() => '?').join(',')})`,
    ids,
  );
  const keys = new Map(products.map(row => [Number(row.id), row]));
  const items: FacturamaIncome['Items'] = [];
  let sumGross = 0;
  let sumDiscount = 0;
  let sumTax = 0;
  for (const line of invoice.lines) {
    const entry = keys.get(line.productId);
    const product = entry?.product ?? '';
    const unit = entry?.unit ?? '';
    const code = normalize(line.productCode);
    const description = normalize(line.description);
    const label = code || String(line.id);
    if (!validProductCode(product, day)) return { reason: `Corrige la clave SAT de producto de la partida ${label}.` };
    if (!validUnitCode(unit, day)) return { reason: `Corrige la clave SAT de unidad de la partida ${label}.` };
    if (!fiscalText(code, 100) || !fiscalText(description, 1000)) {
      return { reason: `Revisa el código interno y la descripción de la partida ${label}.` };
    }
    const quantity = line.fulfilledQuantity;
    const gross = cents(quantity * line.grossPrice);
    const net = cents(line.amount);
    if (!Number.isFinite(gross) || !Number.isFinite(net) || quantity <= 0 || gross < net || net <= 0) {
      return { reason: `Revisa la cantidad, precio y descuento de la partida ${label}.` };
    }
    const lineDiscount = gross - net;
    const base = net / 100;
    const vat = decimals(base * 0.16);
    sumGross += gross;
    sumDiscount += lineDiscount;
    sumTax += vat;
    items.push({
      ProductCode: product, IdentificationNumber: code, UnitCode: unit, Description: description,
      Quantity: quantity, UnitPrice: line.grossPrice, Subtotal: gross / 100, ...(lineDiscount && { Discount: lineDiscount / 100 }),
      TaxObject: '02', Taxes: [{ Name: 'IVA', Rate: 0.16, Base: base, Total: vat, IsRetention: false }],
      Total: decimals(base + vat),
    });
  }
  const { subtotal, discount, tax, total } = invoice.totals;
  if (sumGross !== cents(subtotal) || sumDiscount !== cents(discount) || cents(sumTax) !== cents(tax)
    || sumGross - sumDiscount + cents(sumTax) !== cents(total)) {
    return { reason: 'Los conceptos y el IVA de 16% deben cuadrar con los importes guardados en la factura.' };
  }
  return { items };
}

type SandboxIssuer = { taxId: string; fiscalRegime: string; postalCode: string };

export function facturamaInvoiceDraft(invoice: InvoiceProps) {
  return invoiceSandboxDraft(invoice, 'facturama', { taxId: facturamaSandboxIssuerRfc, fiscalRegime: '601', postalCode: '42501' });
}

export async function invoiceSandboxDraft(invoice: InvoiceProps, provider: SandboxStampProvider,
  issuer: SandboxIssuer): Promise<SandboxStampDraft | { reason: string }> {
  const folio = invoiceFolioParts(invoice.number);
  const { issuedAt, dueAt } = invoice.dates;
  const { total, freight, insurance, other, exciseTax } = invoice.totals;
  if (!folio || !issuedAt || !dueAt || dueAt <= issuedAt || invoice.currency.id !== 1 || total <= 0 ||
    freight !== 0 || insurance !== 0 || other !== 0 || exciseTax !== 0 || !invoice.lines.length) {
    return { reason: 'La prueba requiere una factura web a crédito en pesos con IVA de 16% y partidas de mercancía.' };
  }
  const date = mexicoClock.format(new Date()).replace(' ', 'T');
  const day = date.slice(0, 10);
  if (provider === 'factura-digital' && (!validPostalCode(issuer.postalCode, day) || !compatibleCfdiUses(issuer.taxId, issuer.fiscalRegime, day)?.length)) {
    return { reason: 'Revisa el código postal de expedición y el régimen fiscal del emisor de prueba.' };
  }
  const customer = await receiverFor(invoice, day);
  if (customer.reason !== undefined) return { reason: customer.reason };
  const lines = await itemsFor(invoice, day);
  if (lines.reason !== undefined) return { reason: lines.reason };
  if (provider === 'factura-digital' && lines.items.some(item => Buffer.byteLength(item.Description, 'utf8') > 999)) {
    return { reason: 'Factura Digital Sandbox admite descripciones de partida de hasta 999 bytes.' };
  }
  const { receiver, cfdiUses } = customer;
  const input = {
    NameId: '1', CfdiType: 'I', Currency: 'MXN',
    Folio: folio.folio, Serie: folio.series, ExpeditionPlace: issuer.postalCode, Exportation: '01',
    PaymentMethod: 'PPD', PaymentForm: '99',
    Issuer: { Rfc: issuer.taxId, FiscalRegime: issuer.fiscalRegime,
      ...(provider === 'facturama' && { Name: 'ESCUELA KEMPER URGATE' }) },
    Receiver: { Rfc: receiver.taxId, Name: receiver.name, FiscalRegime: receiver.fiscalRegime, TaxZipCode: receiver.postalCode },
    Items: lines.items,
  };
  const version = createHash('sha256').update(JSON.stringify([invoice.id, invoice.customer.id, provider, input, cfdiUses])).digest('hex');
  return {
    preview: {
      version, receiver, cfdiUses,
      items: lines.items.map(item => ({
        code: item.IdentificationNumber!, description: item.Description, productCode: item.ProductCode, unitCode: item.UnitCode,
        quantity: item.Quantity, unitPrice: item.UnitPrice, subtotal: item.Subtotal, discount: item.Discount ?? 0,
        tax: item.Taxes[0].Total, total: item.Total,
      })),
    },
    request: cfdiUse => {
      const request = { ...input, Date: date, Receiver: { ...input.Receiver, CfdiUse: cfdiUse } };
      return provider === 'factura-digital' ? { provider, input: sandboxIncome.parse(request) } : facturamaIncome.parse(request);
    },
  };
}
