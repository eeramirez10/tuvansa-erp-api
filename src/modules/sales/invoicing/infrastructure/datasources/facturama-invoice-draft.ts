import { createHash } from 'node:crypto';
import { readHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import { clientCatalogRecord } from '../../../../accounts-receivable/clients/infrastructure/datasources/postgres-client-catalog.js';
import type { SandboxStampDraft } from '../../domain/datasources/sandbox-invoice-stamp.js';
import { invoiceFolioParts, type InvoiceProps } from '../../domain/entities/invoice.js';
import { facturamaIncome, facturamaSandboxIssuerRfc, type FacturamaIncome } from '../services/facturama-sandbox.js';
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
  // Derivada. Resolve only the fiscal record of the customer already linked to the invoice.
  const [[legacy], catalog] = await Promise.all([
    readHistory<{ rfc: string | null; name: string | null; zip: string | null; regime: string | null; active: number }>(
      "SELECT CLIRFC AS rfc, CLINOM AS name, CLICP AS zip, CLIREGIMEN AS regime, (CLIBAJA='1900-12-31') AS active FROM FCLI WHERE CLISEQ=?",
      [invoice.customer.id],
    ),
    clientCatalogRecord(invoice.customer.id),
  ]);
  if (catalog?.deleted || catalog?.blocked === true || (catalog?.blocked !== false && !(legacy
    ? Number(legacy.active) === 1 : catalog?.document.isActive))) {
    return { reason: 'El cliente de la factura está bloqueado, dado de baja o no está disponible.' };
  }
  const taxId = normalize(catalog?.changes.taxId ?? legacy?.rfc ?? catalog?.document.fiscal.taxId).toUpperCase();
  const name = normalize(catalog?.changes.name ?? legacy?.name ?? catalog?.document.name);
  const postalCode = normalize(catalog?.changes.postalCode ?? legacy?.zip ?? catalog?.document.address.postalCode);
  const fiscalRegime = normalize(legacy?.regime);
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

export async function facturamaInvoiceDraft(invoice: InvoiceProps): Promise<SandboxStampDraft | { reason: string }> {
  const folio = invoiceFolioParts(invoice.number);
  const { issuedAt, dueAt } = invoice.dates;
  const { total, freight, insurance, other, exciseTax } = invoice.totals;
  if (!folio || !issuedAt || !dueAt || dueAt <= issuedAt || invoice.currency.id !== 1 || total <= 0 ||
    freight !== 0 || insurance !== 0 || other !== 0 || exciseTax !== 0 || !invoice.lines.length) {
    return { reason: 'La prueba requiere una factura web a crédito en pesos con IVA de 16% y partidas de mercancía.' };
  }
  const date = mexicoClock.format(new Date()).replace(' ', 'T');
  const day = date.slice(0, 10);
  const customer = await receiverFor(invoice, day);
  if (customer.reason !== undefined) return { reason: customer.reason };
  const lines = await itemsFor(invoice, day);
  if (lines.reason !== undefined) return { reason: lines.reason };
  const { receiver, cfdiUses } = customer;
  const input = {
    NameId: '1', CfdiType: 'I', Currency: 'MXN',
    Folio: folio.folio, Serie: folio.series, ExpeditionPlace: '42501', Exportation: '01',
    PaymentMethod: 'PPD', PaymentForm: '99',
    Issuer: { Rfc: facturamaSandboxIssuerRfc, Name: 'ESCUELA KEMPER URGATE', FiscalRegime: '601' },
    Receiver: { Rfc: receiver.taxId, Name: receiver.name, FiscalRegime: receiver.fiscalRegime, TaxZipCode: receiver.postalCode },
    Items: lines.items,
  };
  const version = createHash('sha256').update(JSON.stringify([invoice.id, invoice.customer.id, input, cfdiUses])).digest('hex');
  return {
    preview: {
      version, receiver, cfdiUses,
      items: lines.items.map(item => ({
        code: item.IdentificationNumber!, description: item.Description, productCode: item.ProductCode, unitCode: item.UnitCode,
        quantity: item.Quantity, unitPrice: item.UnitPrice, subtotal: item.Subtotal, discount: item.Discount ?? 0,
        tax: item.Taxes[0].Total, total: item.Total,
      })),
    },
    request: cfdiUse => facturamaIncome.parse({ ...input, Date: date, Receiver: { ...input.Receiver, CfdiUse: cfdiUse } }),
  };
}
