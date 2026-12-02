import { readHistory, usePostgresHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import { falmcatKinds, familyGroups, isFalmcatKind, type CatalogField, type CatalogGroup,
  type CatalogRecord, type CatalogValue, type NativeCatalogs } from '../../domain/catalog.js';
import { catalogFields, catalogIdentity } from '../../domain/catalog-fields.js';

const numberedGroups = Array.from({ length: 9 }, (_, index) => String(index + 1));
const parameterTitles = numberedGroups.map(group => `CIAPAR${group}`);
const familyTitles = numberedGroups.map(group => `CIAFAMPAR${group}`);
const clean = (value: unknown) => String(value ?? '').trim();
const groupLabels = (row: Record<string, unknown> | undefined, columns: string[]): CatalogGroup[] =>
  columns.map((column, index) => ({ code: String(index + 1), label: clean(row?.[column]) || `Grupo ${index + 1}` }));

function fieldValue(field: CatalogField, row: Record<string, unknown>): CatalogValue {
  const value: unknown = row[field.key];
  switch (field.type) {
    case 'date':
    case 'datetime': {
      const iso = clean(value);
      return iso.slice(0, 10) > '1900-12-31' ? iso.replace(' ', 'T') : null;
    }
    case 'number':
    case 'choice':
      return Number(value ?? 0);
    case 'boolean':
      return Number(value ?? 0) !== 0;
    default:
      return clean(value);
  }
}

function projection(field: CatalogField) {
  if (field.key === 'AVAILABLE') return '(AGCREDITO - AGSALDO) AS "AVAILABLE"';
  if (!usePostgresHistory() && (field.type === 'date' || field.type === 'datetime')) return `CAST(${field.key} AS CHAR) AS ${field.key}`;
  return `${field.key} AS "${field.key}"`;
}

export const mysqlCatalogs: NativeCatalogs = {
  async scope(kind, company) {
    if (kind === 'units' || isFalmcatKind(kind)) {
      return { company, defaultGroup: '', groups: [], warehousesEnabled: true };
    }
    // Derivada. Lee los grupos y el indicador que usan MCATALOGOS/4-6.
    const [row] = await readHistory<Record<string, unknown>>(
      `SELECT CIACODN AS "CIACODN", CIAFAMCODN AS "CIAFAMCODN", SUBSTRING(CIAPLUGS,22,1) AS "MULTIWAREHOUSE",
        ${[...parameterTitles, ...familyTitles].map(column => column + ' AS "' + column + '"').join(',')}
       FROM FCIA WHERE CIASEQ=1 AND CIAALIAS='TUVANSA'`);
    if (kind === 'parameters') {
      return { company, defaultGroup: clean(row?.CIACODN) || '1',
        groups: groupLabels(row, parameterTitles), warehousesEnabled: true };
    }
    if (kind === 'families') {
      const rows = await readHistory<Record<string, unknown>>("SELECT DISTINCT TRIM(FAMT) AS code FROM FFAM WHERE FAMT<>'' ORDER BY code");
      const names = new Map(groupLabels(row, familyTitles).map(group => [group.code, group]));
      const defaultGroup = clean(row?.CIAFAMCODN) || '0';
      if (!names.has(defaultGroup)) names.set(defaultGroup, { code: defaultGroup, label: `Grupo ${defaultGroup}` });
      for (const code of [...familyGroups, ...rows.map(item => clean(item.code))]) {
        if (/^[A-Z0-9]$/.test(code) && !names.has(code)) names.set(code, { code, label: `Grupo ${code}` });
      }
      return { company, defaultGroup, groups: [...names.values()].sort((a, b) => a.code.localeCompare(b.code)),
        warehousesEnabled: true };
    }
    return { company, defaultGroup: '', groups: [],
      warehousesEnabled: kind !== 'warehouses' || clean(row?.MULTIWAREHOUSE) === 'X' };
  },
  async records(kind, company) {
    // Derivada. Tabla y columnas provienen de las definiciones internas, y multicía se parametriza.
    const { table, id, code } = catalogIdentity[kind];
    const fields = catalogFields[kind];
    const group = kind === 'families' ? 'FAMT' : kind === 'parameters' ? 'AGT' : "''";
    const typed = isFalmcatKind(kind);
    const branch = kind === 'warehouses' ? 'CATMULTICIA' : typed ? 'CATCIA' : '0';
    const centerKey = kind === 'cost-centers' ? ' AND TRIM(CATKEY)=CONCAT(TRIM(CATTIPO),TRIM(CATCOD))' : '';
    const where = kind === 'warehouses' ? "WHERE TRIM(CATTIPO)='' AND CATMULTICIA IN (0,?)"
      : typed ? 'WHERE TRIM(CATTIPO)=? AND CATCIA IN (0,?)' + centerKey
      : kind === 'parameters' ? "WHERE AGT IN ('1','2','3','4','5','6','7','8','9')" : '';
    const parameters = kind === 'warehouses' ? [company] : typed ? [falmcatKinds[kind], company] : [];
    const rows = await readHistory<Record<string, unknown>>(
      `SELECT ${id} AS id, ${code} AS code, ${group} AS catalog_group, ${branch} AS company,
       ${fields.map(projection).join(',')} FROM ${table} ${where}`, parameters);
    return rows.map((row): CatalogRecord => ({
      id: Number(row.id), code: clean(row.code), group: clean(row.catalog_group), company: Number(row.company),
      fields: Object.fromEntries(fields.map(field => [field.key, fieldValue(field, row)])),
      revision: 0, updatedAt: null, updatedBy: null, deleted: false,
    }));
  },
  async unitInUse(code) {
    const rows = await readHistory<Record<string, unknown>>('SELECT 1 FROM FINV WHERE UCOD=? LIMIT 1', [code]);
    return rows.length > 0;
  },
};

