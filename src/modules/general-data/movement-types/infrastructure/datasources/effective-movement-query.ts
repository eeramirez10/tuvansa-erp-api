import type { RowDataPacket, ExecuteValues } from 'mysql2';
import { readHistory, usePostgresHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import { legacyMysqlPool } from '../../../../../shared/infrastructure/database/legacy-mysql-pool.js';
import { movementDefaults, newMovementType, type MovementOverlay, type MovementSettings } from '../../domain/movement-type.js';
import { movementColumns } from './mysql-general-data.js';
import { postgresMovementTypes, type MovementReadScope } from './postgres-movement-types.js';

type Value = string | number | boolean | null;
const fields = Object.entries(movementColumns) as [keyof MovementSettings, string][];
const passthrough = ['TIAVISO', 'TIPRINTER', 'TILINEAS', 'TIIMPLTD'] as const;
const identity = ['TISEQ', 'TIMULTICIA', 'TIMODULO', 'TICLA'] as const;
const referenceFields = new Set(['TICLA', 'TICONVERTIR', 'TICONVERTIRFRANQ', 'TICONVERTIRNEG', 'TICONVERTIRFRANG', 'TIAFECTA', 'TIALM', 'TICUENTA']);
const decimalFields = new Set(['TIIVA0', 'TIIVA1', 'TIIVA2', 'TIRETIVA', 'TIAFCXC', 'TIAFINV', 'TIAFAGT',
  'TIAFVTS', 'TIAFBCS', 'TILARGO', 'TILARGO2', 'TIMARGENSUP', 'TIMARGENINF']);
const binds = (value: Value, column: string) => {
  if (value === null) return 'NULL';
  if (typeof value === 'string') return referenceFields.has(column)
    ? 'CONVERT(? USING macroman) COLLATE macroman_bin' : 'CONVERT(? USING utf8) COLLATE utf8_bin';
  return decimalFields.has(column) ? 'CAST(? AS DECIMAL(18,2))' : 'CAST(? AS SIGNED)';
};

// MySQL 5.1 supports derived tables. Keep the callers' joins, scope and predicates outside
// the effective relation so that a changed setting can add or remove an eligible row.
export function effectiveMovementRelation(overlays: MovementOverlay[], postgres = false) {
  const values: Value[] = [];
  const base = overlays.filter(row => row.legacy);
  const local = overlays.filter(row => !row.legacy);
  const changed = fields.filter(([key]) => base.some(row => row.changes[key] !== undefined));
  const changedColumns = new Set(changed.map(([, column]) => column));
  if (!changed.length && !local.length) return { sql: 'FTIPMV', values };

  const select = (columns: ReadonlyArray<readonly [string, Value]>) => 'SELECT ' + columns.map(([column, value]) => {
    if (value !== null) values.push(typeof value === 'boolean' ? Number(value) : value);
    return `${postgres && value !== null ? (typeof value === 'string' ? 'CAST(? AS text)' : 'CAST(? AS numeric)') : binds(value, column)} AS ${column}`;
  }).join(',');
  const keys = (row: MovementOverlay) => [row.id, row.company, row.module, row.code] as const;
  const patches = changed.length ? base.map(row => select([
    ...identity.map((column, index) => [column, keys(row)[index]!] as const),
    ...changed.map(([key, column]) => [column, row.changes[key] ?? null] as const),
  ])).join(' UNION ALL ') : '';
  const join = patches ? ` LEFT JOIN (${patches}) AS edits
    ON edits.TISEQ=t.TISEQ AND edits.TIMULTICIA=t.TIMULTICIA AND edits.TIMODULO=t.TIMODULO
    AND UPPER(TRIM(edits.TICLA))=UPPER(TRIM(t.TICLA))` : '';
  const effectiveColumns = fields.map(([key, column]) => {
    const native = !postgres && typeof movementDefaults[key] === 'string' && !referenceFields.has(column)
      ? `CONVERT(t.${column} USING utf8) COLLATE utf8_bin` : `t.${column}`;
    return changedColumns.has(column) ? `COALESCE(edits.${column},${native}) AS ${column}` : native + ` AS ${column}`;
  });
  const columns = [...identity.map(column => `t.${column}`), ...effectiveColumns, ...passthrough.map(column => `t.${column}`)];
  const added = local.map(row => {
    const { settings } = newMovementType(row);
    return select([
      ...identity.map((column, index) => [column, keys(row)[index]!] as const),
      ...fields.map(([key, column]) => [column, settings[key]] as const),
      ['TIAVISO', 0], ['TIPRINTER', 0], ['TILINEAS', 0], ['TIIMPLTD', ''],
    ]);
  });
  return { sql: `(SELECT ${columns.join(',')} FROM FTIPMV AS t${join}${added.map(sql => ' UNION ALL ' + sql).join('')})`, values };
}

export async function queryEffectiveMovementTypes<T extends RowDataPacket[]>(
  sql: string, params: ExecuteValues[] = [], scope: MovementReadScope = {}, supportsPostgres = false,
) {
  const postgres = supportsPostgres && usePostgresHistory();
  const relation = effectiveMovementRelation(await postgresMovementTypes.all(scope), postgres);
  // Every marker is a table reference followed by the alias used by the caller.
  // Copy bind parameters in SQL order, including repeated references in one query.
  const parts = sql.split('{{FTIPMV}}');
  const values: ExecuteValues[] = [];
  let offset = 0;
  for (const part of parts.slice(0, -1)) {
    const count = [...part.matchAll(/'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|(\?)/g)].filter(match => match[1]).length;
    values.push(...params.slice(offset, offset + count), ...relation.values);
    offset += count;
  }
  values.push(...params.slice(offset));
  const statement = parts.join(relation.sql);
  if (postgres) {
    const safeValues = values.map(value => {
      if (value === null || typeof value === 'number' || typeof value === 'string') return value;
      throw new Error('Par?metro inv?lido en el cat?logo efectivo de movimientos.');
    });
    return [await readHistory(statement, safeValues) as T, []] as const;
  }
  return legacyMysqlPool.execute<T>(statement, values);
}
