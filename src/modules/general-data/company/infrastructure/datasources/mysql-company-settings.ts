import { readHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import { ApplicationError } from '../../../../../shared/domain/errors/application-error.js';
import {
  validSpecialTag, type CompanyBaseSection, type CompanyField, type CompanySectionName, type CompanyValue, type ReadCompanySection,
} from '../../domain/company-settings.js';
import { companyNativeFields } from './company-fields.js';
import { postgresCompanySettings } from './postgres-company-settings.js';

const fygKeys = {
  'special-parameters': 'PARAMS_ESPECIALES',
  'commission-volume': '>TabLimVolFamCom',
  'inventory-specifications': 'TITULOS_ESPECIFIC_INV',
} as const;

function fromNativeValue(field: CompanyField, value: unknown): CompanyValue {
  switch (field.type) {
    case 'number': return Number(value ?? 0);
    case 'boolean': return Number(value ?? 0) !== 0;
    case 'date': return typeof value === 'string' && value > '1900-12-31' ? value : null;
    default: return String(value ?? '').trimEnd();
  }
}

function ltdValues(raw: string) {
  const chunks = raw.split('\x0e');
  return Object.fromEntries(chunks.flatMap((chunk, index) => {
    if (!chunk.startsWith(':') || !validSpecialTag(chunk.slice(1))) return [];
    const value = chunks[index + 1] ?? '';
    const length = Number(value.slice(0, 5).trim());
    return Number.isInteger(length) && length >= 0 ? [[chunk.slice(1), value.slice(5, 5 + length)]] : [];
  }));
}

function ltdSection(raw: string, section: 'special-parameters' | 'inventory-specifications'): CompanyBaseSection {
  const native = ltdValues(raw);
  const inventorySpec = section === 'inventory-specifications';
  const group = inventorySpec ? 'Títulos de especificaciones' : 'Parámetros especiales';
  const keys = inventorySpec ? Array.from({ length: 13 }, (_, i) => 'Titulo' + (i + 1)) : Object.keys(native);
  const fields = keys.map((key): CompanyField => ({
    key, label: inventorySpec ? 'Título ' + key.slice(6) : key, group, type: 'text', maxLength: inventorySpec ? 120 : 1000,
  }));
  return { fields, values: Object.fromEntries(keys.map(key => [key, native[key] ?? ''])) };
}

const commissionColumns = [
  { key: 'family', label: 'Familia', type: 'text', maxLength: 13 },
  { key: 'limit1', label: 'Límite 1', type: 'number', min: 0, max: 9999999999, step: 1 },
  { key: 'limit2', label: 'Límite 2', type: 'number', min: 0, max: 9999999999, step: 1 },
] as const;

const commissionFields = (count: number) => Array.from({ length: count }, (_, index) =>
  commissionColumns.map(({ key, ...field }): CompanyField =>
    ({ ...field, key: key + (index + 1), group: 'Familia ' + (index + 1) }))).flat();

function commissionSection(raw: string): CompanyBaseSection {
  // El formato que lee y guarda ECIATLVFC reserva 13 posiciones a la familia y 10 a cada límite.
  const decode = (row: string) => {
    const family = row.slice(0, 13).trim();
    const first = row.slice(13, 23).trim();
    const second = row.slice(23, 33).trim();
    if (!family || !/^\d+$/.test(first) || !/^\d+$/.test(second)) return [];
    return [[family, Number(first), Number(second)] as const];
  };
  const blocks = (width: number) => raw.length % width === 0
    ? Array.from({ length: raw.length / width }, (_, i) => raw.slice(i * width, (i + 1) * width).slice(-33)) : [];
  const decoded = [blocks(33), blocks(34)].find(rows => rows.length > 0 && rows.every(row => decode(row).length === 1));
  if (raw && !decoded) throw new ApplicationError('El formato heredado de los límites por familia requiere revisión.',
    'COMPANY_VOLUME_FORMAT_UNSUPPORTED', 422);
  const rows = (decoded ?? []).flatMap(decode);
  const fields = commissionFields(rows.length + 1);
  return {
    fields,
    values: Object.fromEntries(fields.map((field, index) => [
      field.key, rows[Math.floor(index / 3)]?.[index % 3] ?? (field.type === 'text' ? '' : 0),
    ])),
  };
}

async function readFygSection(section: keyof typeof fygKeys): Promise<CompanyBaseSection> {
  const [row] = await readHistory<{ ygdat: string | null }>('SELECT YGDAT AS ygdat FROM FYG WHERE YGKEY=? ORDER BY YGSEQ LIMIT 1', [fygKeys[section]]);
  const value = String(row?.ygdat ?? '');
  return section === 'commission-volume' ? commissionSection(value) : ltdSection(value, section);
}

export const readMysqlCompanySection: ReadCompanySection = async (section: CompanySectionName) => {
  // Derivada del esquema de FCIA y los controles de las ventanas ECIA.
  if (section in fygKeys) return readFygSection(section as keyof typeof fygKeys);
  const native = companyNativeFields[section as keyof typeof companyNativeFields];
  const columns = [...new Set(native.map(field => field.column))];
  const [row] = await readHistory<Record<string, unknown>>(
    `SELECT ${columns.map(column => column + ' AS "' + column + '"').join(',')} FROM FCIA WHERE CIASEQ=1 AND CIAALIAS='TUVANSA'`);
  if (!row) return null;
  return {
    fields: native.map(({ column: _column, ...field }) => field),
    values: Object.fromEntries(native.map(field => [field.key, fromNativeValue(field, row[field.column])])),
  };
};

export async function effectiveInventorySpecificationTitles() {
  const [base, overlay] = await Promise.all([
    readFygSection('inventory-specifications'), postgresCompanySettings.load(),
  ]);
  const values = { ...base.values, ...overlay.changes['inventory-specifications'] };
  return base.fields.map(({ key }) => String(values[key] ?? ''));
}

