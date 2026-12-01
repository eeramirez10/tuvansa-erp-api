import type { ExecuteValues, RowDataPacket } from 'mysql2/promise';
import { readHistory, usePostgresHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import { legacyMysqlPool } from '../../../../../shared/infrastructure/database/legacy-mysql-pool.js';
import { queryEffectiveMovementTypes } from '../../../movement-types/infrastructure/datasources/effective-movement-query.js';
import type { MovementReadScope } from '../../../movement-types/infrastructure/datasources/postgres-movement-types.js';
import type { CompanyOverlay, CompanyValue } from '../../domain/company-settings.js';
import { companyNativeFields } from './company-fields.js';
import { postgresCompanySettings } from './postgres-company-settings.js';

function sqlValue(value: CompanyValue, type: string, postgres: boolean) {
  if (postgres) {
    if (type === 'boolean' || type === 'number' || type === 'choice') return { bind: Number(value), expression: 'CAST(? AS numeric)' };
    return { bind: String(value ?? (type === 'date' ? '1900-12-31' : '')), expression: 'CAST(? AS text)' };
  }
  if (type === 'date') return { bind: value ?? '1900-12-31', expression: 'CAST(? AS DATE)' };
  if (type === 'boolean') return { bind: Number(value), expression: 'CAST(? AS UNSIGNED)' };
  if (type === 'number' || type === 'choice') return { bind: Number(value), expression: 'CAST(? AS DECIMAL(23,8))' };
  return { bind: String(value ?? ''), expression: 'CONVERT(CONVERT(CAST(? AS BINARY) USING utf8) USING macroman) COLLATE macroman_bin' };
}

const markers = /\{\{FCIA(!?)\}\}/g;
const sqlParts = /'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|(\?)/g;

// Derived table works on MySQL 5.1. Keep untouched columns on the authoritative row and
// substitute only configured fields on the Mexico row. FCIA! uses a caller-supplied alias.
export function effectiveCompanyQuery(source: string, parameters: ExecuteValues[], overlay: CompanyOverlay, postgres = false) {
  const edits = new Map<string, ReturnType<typeof sqlValue>>();
  for (const { key, column, type, readOnly } of Object.values(companyNativeFields).flat()) {
    if (readOnly) continue;
    for (const changes of Object.values(overlay.changes)) {
      const value = changes[key];
      if (value !== undefined) edits.set(column, sqlValue(value, type, postgres));
    }
  }
  const columns = [...new Set(source.match(/\bCIA[A-Z0-9]+\b/g) ?? [])].sort();
  if (!columns.some(column => edits.has(column))) {
    return { sql: source.replace(markers, 'FCIA'), values: parameters };
  }
  const binds: ExecuteValues[] = [];
  const projections = columns.map(column => {
    const edit = edits.get(column);
    if (!edit) return 'native.' + column;
    binds.push(edit.bind);
    return `CASE WHEN native.CIASEQ=1 AND native.CIAALIAS='TUVANSA' THEN ${edit.expression} ELSE native.${column} END AS ${column}`;
  });
  const relation = '(SELECT ' + projections.join(',') + ' FROM FCIA native)';
  const values: ExecuteValues[] = [];
  let last = 0;
  let offset = 0;
  const sql = source.replace(markers, (match, externalAlias: string, index: number) => {
    const count = [...source.slice(last, index).matchAll(sqlParts)].filter(item => item[1]).length;
    values.push(...parameters.slice(offset, offset + count), ...binds);
    offset += count;
    last = index + match.length;
    return externalAlias ? relation : relation + ' AS FCIA';
  });
  values.push(...parameters.slice(offset));
  return { sql, values };
}

export async function prepareEffectiveCompanyQuery(source: string, values: ExecuteValues[] = [], postgres = false) {
  return effectiveCompanyQuery(source, values, await postgresCompanySettings.load(), postgres);
}

export async function queryEffectiveCompany<T extends RowDataPacket[]>(source: string, values: ExecuteValues[] = [], supportsPostgres = false) {
  const postgres = supportsPostgres && usePostgresHistory();
  const query = await prepareEffectiveCompanyQuery(source, values, postgres);
  if (postgres) {
    const safeValues = query.values.map(value => {
      if (value === null || typeof value === 'number' || typeof value === 'string') return value;
      throw new Error('Parámetro inválido en los datos efectivos de compañía.');
    });
    return [await readHistory(query.sql, safeValues) as T, []] as const;
  }
  return legacyMysqlPool.execute<T>(query.sql, query.values);
}

export async function queryEffectiveCompanyMovement<T extends RowDataPacket[]>(
  source: string, values: ExecuteValues[] = [], scope: MovementReadScope = {}, supportsPostgres = false,
) {
  const query = await prepareEffectiveCompanyQuery(source, values, supportsPostgres && usePostgresHistory());
  return queryEffectiveMovementTypes<T>(query.sql, query.values, scope, supportsPostgres);
}

