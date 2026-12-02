import { readHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import { clientCatalogRecord } from '../../../../accounts-receivable/clients/infrastructure/datasources/postgres-client-catalog.js';
import { invoiceFolioParts, type InvoiceProps } from '../../domain/entities/invoice.js';
import { facturamaIncome, facturamaSandboxIssuerRfc, type FacturamaIncome } from '../services/facturama-sandbox.js';

const mexicoClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Mexico_City', dateStyle: 'short', timeStyle: 'medium',
});
const demoReceiver = {
  Rfc: 'URE180429TM6', Name: 'UNIVERSIDAD ROBOTICA ESPAÑOLA', CfdiUse: 'G01', FiscalRegime: '601', TaxZipCode: '86991',
};
const cents = (value: number) => Math.round(value * 100);
const decimals = (value: number) => Number(value.toFixed(6));

export async function facturamaInvoiceDraft(invoice: InvoiceProps, demonstration = false): Promise<{ payload: FacturamaIncome } | { reason: string }> {
  const folio = invoiceFolioParts(invoice.number);
  const { issuedAt, dueAt } = invoice.dates;
  const { subtotal, discount, tax, total, freight, insurance, other, exciseTax } = invoice.totals;
  if (!folio || !issuedAt || !dueAt || dueAt <= issuedAt || invoice.currency.id !== 1 || total <= 0 ||
    freight !== 0 || insurance !== 0 || other !== 0 || exciseTax !== 0 || !invoice.lines.length) {
    return { reason: 'El ensayo requiere una factura web a crédito en pesos con IVA de 16% y partidas de mercancía.' };
  }
  if (!demonstration) {
    const [[client], catalog] = await Promise.all([
      readHistory<{ rfc: string; name: string; zip: string; regime: string }>(
        'SELECT TRIM(CLIRFC) AS rfc, TRIM(CLINOM) AS name, TRIM(CLICP) AS zip, TRIM(CLIREGIMEN) AS regime FROM FCLI WHERE CLISEQ=?',
        [invoice.customer.id],
      ),
      clientCatalogRecord(invoice.customer.id),
    ]);
    if (!client || catalog?.deleted || catalog?.blocked === true ||
      (catalog?.changes.taxId ?? client.rfc) !== demoReceiver.Rfc || (catalog?.changes.name ?? client.name) !== demoReceiver.Name ||
      (catalog?.changes.postalCode ?? client.zip) !== demoReceiver.TaxZipCode || client.regime !== demoReceiver.FiscalRegime) {
      return { reason: 'Para enviar al sandbox, utiliza el cliente de demostración URE180429TM6 con sus datos fiscales de prueba.' };
    }
  }
  const ids = [...new Set(invoice.lines.map(line => line.productId))];
  const products = await readHistory<{ id: string; product: string; unit: string }>(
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
    if (!entry || !/^\d{8}$/.test(entry.product) || !/^[A-Z0-9]{2,3}$/.test(entry.unit)) {
      return { reason: `Completa las claves SAT de producto y unidad de la partida ${line.productCode}.` };
    }
    const quantity = line.fulfilledQuantity;
    const gross = cents(quantity * line.grossPrice);
    const net = cents(line.amount);
    if (quantity <= 0 || gross < net || net <= 0) {
      return { reason: `Revisa la cantidad, precio y descuento de la partida ${line.productCode}.` };
    }
    const lineDiscount = gross - net;
    const base = net / 100;
    const vat = decimals(base * 0.16);
    sumGross += gross;
    sumDiscount += lineDiscount;
    sumTax += vat;
    items.push({
      ProductCode: entry.product, UnitCode: entry.unit, Description: demonstration ? 'CONCEPTO DE PRUEBA' : line.description,
      Quantity: quantity, UnitPrice: line.grossPrice, Subtotal: gross / 100, ...(lineDiscount && { Discount: lineDiscount / 100 }),
      TaxObject: '02', Taxes: [{ Name: 'IVA', Rate: 0.16, Base: base, Total: vat, IsRetention: false }],
      Total: decimals(base + vat),
    });
  }
  if (sumGross !== cents(subtotal) || sumDiscount !== cents(discount) || cents(sumTax) !== cents(tax)
    || sumGross - sumDiscount + cents(sumTax) !== cents(total)) {
    return { reason: 'Los conceptos y el IVA de 16% deben cuadrar con los importes guardados en la factura.' };
  }
  const parsed = facturamaIncome.safeParse({
    NameId: '1', CfdiType: 'I', Currency: 'MXN', Date: mexicoClock.format(new Date()).replace(' ', 'T'),
    Folio: folio.folio, Serie: folio.series, ExpeditionPlace: '42501', Exportation: '01',
    PaymentMethod: 'PPD', PaymentForm: '99',
    Issuer: { Rfc: facturamaSandboxIssuerRfc, Name: 'ESCUELA KEMPER URGATE', FiscalRegime: '601' },
    Receiver: demoReceiver, Items: items,
  });
  return parsed.success ? { payload: parsed.data } : { reason: 'Revisa que los datos y conceptos del CFDI de prueba estén completos.' };
}
