import type { CompanyField } from '../../domain/company-settings.js';

type NativeCompanyField = CompanyField & { column: string };
type TextOptions = Pick<CompanyField, 'readOnly' | 'required'>;
type NumberOptions = Pick<CompanyField, 'readOnly' | 'required' | 'max' | 'min' | 'step'>;

const text = (key: string, column: string, label: string, group: string, maxLength: number, options: TextOptions = {}): NativeCompanyField =>
  ({ key, column, label, group, type: 'text', maxLength, ...options });
const number = (key: string, column: string, label: string, group: string, options: NumberOptions = {}): NativeCompanyField =>
  ({ key, column, label, group, type: 'number', ...options });
const date = (key: string, column: string, label: string, group: string, readOnly = false): NativeCompanyField =>
  ({ key, column, label, group, type: 'date', readOnly });
const flag = (key: string, column: string, label: string, group: string, readOnly = false): NativeCompanyField =>
  ({ key, column, label, group, type: 'boolean', readOnly });
const choice = (key: string, column: string, label: string, group: string, labels: string[]): NativeCompanyField =>
  ({ key, column, label, group, type: 'choice', options: labels.map((label, i) => ({ label, value: String(i) })) });

const money = { min: 0, max: 9999999999999, step: 0.01 };
const uint = { min: 0, max: 2147483647, step: 1 };
const byte = { min: 0, max: 255, step: 1 };
const general: NativeCompanyField[] = [
  text('name', 'CIANAME', 'Razón social', 'Empresa', 80, { required: true }),
  text('alias', 'CIAALIAS', 'Alias', 'Empresa', 15, { readOnly: true }),
  date('createdAt', 'CIAALTA', 'Alta', 'Empresa', true),
  number('rate', 'CIATASA', 'Tasa (%)', 'Empresa', money),
  number('branch', 'CIASUCURSAL', 'Sucursal', 'Empresa', uint),
  ...Array.from({ length: 4 }, (_, i) => text('register' + (i + 1), 'CIAREG' + (i + 1), 'Registro ' + (i + 1), 'Registros', 70)),
  text('warehouse', 'CIAALM', 'Almacén', 'Moneda y almacén', 6),
  text('currency', 'CIAPDD1', 'Moneda', 'Moneda y almacén', 15, { readOnly: true }),
  number('maxBalanceToRemove', 'CIAMAXCXC', 'Máximo a eliminar CxC, CxP', 'Moneda y almacén', money),
  text('familyCharacters', 'CIACARSFAMS', 'Caracteres x fam.', 'Moneda y almacén', 20),
  text('invoiceType', 'CIATMFACT', 'Factura', 'Tipos de movimiento', 2),
  text('creditNoteType', 'CIATMNC', 'N. C.', 'Tipos de movimiento', 2),
  date('lastClosedAt', 'CIACIERRE', 'Último cierre', 'Fechas de captura', true),
  date('captureFrom', 'CIAFI', 'Del', 'Fechas de captura'),
  date('captureUntil', 'CIAFFU', 'Al', 'Fechas de captura'),
  date('fiscalFrom', 'CIAFI', 'Del', 'Ejercicio fiscal', true),
  date('fiscalUntil', 'CIAFF', 'Al', 'Ejercicio fiscal'),
  date('annualSalesFrom', 'CIAVANUALDEL', 'Ventas anuales desde', 'Fechas de captura'),
  text('printer', 'CIAPRINTERNAME', 'Imprimir en', 'Impresión', 1000, { readOnly: true }),
  choice('printerPort', 'CIAPRINTER', 'Puerto', 'Impresión', ['Default', 'MODEM', 'PRINTER', 'LPT1:', 'COM1:', 'LPT2:']),
  text('secondaryPrinter', 'CIAPRINTERNAME2', 'Impresora secundaria', 'Impresión', 1000),
  text('matrixFont', 'CIAMATRIXFONT', 'Tipo p/imp. matriz', 'Impresión', 20),
  { ...text('statementComment', 'CIACOMEDOCTA', 'Comentario estado de cuenta', 'Comentarios e IVA', 900), type: 'textarea' },
  number('ticketMinutePrice', 'CIAVALORMIN', 'Precio por minuto (Tikets)', 'Comentarios e IVA', { ...money, step: 0.001 }),
  number('averageDiscount', 'CIADESCPROM', 'Descuento promedio', 'Comentarios e IVA', { min: 0, max: 100, step: 0.01 }),
  number('cashDiscount', 'CIADESCEFE', 'Descuento pago efectivo', 'Comentarios e IVA', { min: 0, max: 100, step: 0.01 }),
  number('otherDiscounts', 'CIAOTROSDESC', 'Otros descuentos', 'Comentarios e IVA', money),
  number('obsolescence', 'CIAOBS', 'Obsolescencias', 'Comentarios e IVA', money),
  ...Array.from({ length: 6 }, (_, i) => text('comment' + (i + 1), 'CIATIT' + (i + 1), 'Comentario ' + (i + 1), 'Comentarios e IVA', 15)),
  ...Array.from({ length: 3 }, (_, i) => text('extendedDescription' + (i + 1), 'CIATITDE' + (i + 1), 'Descripción ext. ' + (i + 1), 'Comentarios e IVA', 10)),
  number('vatRate', 'CIATASAIVA', 'Tasa IVA (%)', 'Comentarios e IVA', { min: 0, max: 100, step: 1 }),
  number('marginFactor', 'CIAFACTMARGEN', 'Factor margen mínimo', 'Empresa', money),
  flag('hideCosts', 'CIANOCOSTOS', 'No ver costos', 'Sistema y licencia', true),
  flag('security', 'CIACLAVES', 'Seguridad', 'Sistema y licencia', true),
  number('rootLength', 'CIARAIZ', 'Raíz (colores)', 'Empresa', { ...uint, max: 13 }),
  number('colorLength', 'CIATALLA', 'Color', 'Empresa', byte),
  choice('reader', 'CIALECTOR', 'Lector', 'Sistema y licencia', ['COM1', 'ARCHIVO', 'TS']),
  flag('automaticBilling', 'CIAAUTO', 'Facturación automática', 'Sistema y licencia', true),
  text('ediId', 'CIAEDIID', 'EDI ID', 'Sistema y licencia', 16, { readOnly: true }),
  text('version', 'CIAVERSION', 'Versión', 'Sistema y licencia', 10, { readOnly: true }),
  date('updateLimit', 'CIASERIEDATE', 'Fecha límite de actualizaciones', 'Sistema y licencia', true),
  number('idleMinutes', 'CIATIMER', 'Minutos de inactividad', 'Sistema y licencia', { ...uint, readOnly: true }),
  text('path', 'CIAPATH', 'Ruta (Path)', 'Sistema y licencia', 50, { readOnly: true }),
];

const currencies = Array.from({ length: 9 }, (_, i) => {
  const n = i + 1;
  const group = 'Moneda ' + n;
  return [
    text('currencyName' + n, 'CIAPDD' + n, 'Moneda', group, n === 2 ? 16 : 15),
    number('currencyRate' + n, 'CIATIP' + n, 'Paridad', group,
      { min: 0, max: 9999999999, step: 0.00000001, readOnly: n === 1 }),
  ];
}).flat();

const accountGroups = {
  'Clientes y proveedores': [
    ['CIACTACXC', 'Clientes'], ['CIACTAPRV', 'Proveedores'], ['CIACTACXCPOS', 'Clientes POS'],
    ['CIACTADEUD', 'Deudores'], ['CIACTAACR', 'Acreedores'], ['CIACTASALDOSPOS', 'Saldos positivos'],
    ['CIACTASALDOSNEG', 'Saldos negativos'], ['CIACTAANTICIPOS', 'Anticipos'],
  ],
  'Inventarios y ventas': [
    ['CIACTAINV', 'Inventario'], ['CIACTAINVFIS', 'Inventario físico'], ['CIACTAINV2', 'Inventario alterno'],
    ['CIACTACOSVEN', 'Costo de ventas'], ['CIACTARES', 'Resultados'], ['CIACTADEVS', 'Devoluciones'],
    ['CIACTAREDVEN', 'Redondeo de ventas'], ['CIACTATRASPASOS', 'Traspasos'],
  ],
  'IVA y retenciones': [
    ['CIACTAIVAV', 'IVA de ventas'], ['CIACTAIVAC', 'IVA de compras'], ['CIACTAIVAC2', 'IVA alterno'],
    ['CIACTAIVAPEND', 'IVA pendiente'], ['CIACTAIVAGI', 'IVA de gastos inicial'], ['CIACTAIVAGF', 'IVA de gastos final'],
    ['CIACTAIVACOBRODE', 'IVA de cobro de'], ['CIACTAIVACOBROA', 'IVA de cobro a'],
    ['CIACTAIVAPAGODE', 'IVA de pago de'], ['CIACTAIVAPAGOA', 'IVA de pago a'],
    ['CIACTAIVAPAGOACRDE', 'IVA acreditable de'], ['CIACTAIVAPAGOACRA', 'IVA acreditable a'],
    ['CIACTARETIVADE', 'Retención IVA de'], ['CIACTARETIVAA', 'Retención IVA a'],
    ['CIACTARETISRDE', 'Retención ISR de'], ['CIACTARETISRA', 'Retención ISR a'],
    ['CIACTAIEPS', 'IEPS'], ['CIACTAIEPSFIJO', 'IEPS fijo'], ['CIACTAIEPSCOMPRAS', 'IEPS compras'],
  ],
  'Gastos y otras cuentas': [
    ['CIACTABCS', 'Bancos'], ['CIACTAPUENTE', 'Cuenta puente'], ['CIACTAPDV', 'Punto de venta'],
    ['CIACTAGANANCIA', 'Ganancia cambiaria'], ['CIACTAPERDIDA', 'Pérdida cambiaria'],
    ['CIACTAINTERESES', 'Intereses'], ['CIACTAIMPORT', 'Importaciones'], ['CIACTAARANCELES', 'Aranceles'],
    ['CIACTAFLETES', 'Fletes'], ['CIACTARETIVAFLE', 'Retención IVA de fletes'], ['CIACTAOTROS', 'Otros gastos'],
  ],
};
const accountLengths: Record<string, number> = {
  CIACTAACR: 15, CIACTADEUD: 15, CIACTAINV2: 15, CIACTAIVAC2: 13, CIACTAIVAGI: 15, CIACTAIVAGF: 15,
  CIACTAIVACOBRODE: 13, CIACTAIVACOBROA: 13, CIACTAIVAPAGODE: 13, CIACTAIVAPAGOA: 13,
  CIACTAIVAPAGOACRDE: 15, CIACTAIVAPAGOACRA: 15, CIACTARETISRDE: 18,
  CIACTAGANANCIA: 15, CIACTAPERDIDA: 15, CIACTAIMPORT: 15,
};
const accounts = Object.entries(accountGroups).flatMap(([group, fields]) =>
  fields.map(([column, label]) => text(column!, column!, label!, group, accountLengths[column!] ?? 16)));

const address = [
  text('street', 'CIADIR', 'Calle', 'Domicilio', 45),
  text('exteriorNumber', 'CIANUMEXT', 'Número exterior', 'Domicilio', 31),
  text('interiorNumber', 'CIANUMINT', 'Número interior', 'Domicilio', 31),
  text('neighborhood', 'CIACOLONIA', 'Colonia', 'Domicilio', 45),
  text('municipality', 'CIADELEGACION', 'Delegación / Municipio', 'Domicilio', 45),
  text('city', 'CIACD', 'Ciudad', 'Domicilio', 30),
  text('state', 'CIAEDO', 'Estado', 'Domicilio', 16),
  text('postalCode', 'CIACP', 'Código postal', 'Domicilio', 5),
  text('taxId', 'CIARFC', 'RFC', 'Identificación fiscal', 13),
  text('gln', 'CIAGLN', 'GLN', 'Identificación fiscal', 14),
  text('taxRegimes', 'CIAREGIMENES', 'Regímenes fiscales', 'Identificación fiscal', 255),
];

export const companyNativeFields = { general, currencies, accounts, address };
export const allCompanyFields = Object.values(companyNativeFields).flat();

