import type { ExecuteValues, RowDataPacket } from 'mysql2';
import type { PoolConnection } from 'mysql2/promise';
import { readHistory, usePostgresHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import { legacyMysqlPool } from '../../../../../shared/infrastructure/database/legacy-mysql-pool.js';
import type { CatalogOverlay, CatalogValue } from '../../domain/catalog.js';
import { postgresCatalogs } from './postgres-catalogs.js';

type Overlay = Pick<CatalogOverlay, 'id' | 'legacy' | 'deleted' | 'code' | 'group' | 'company' | 'fields'>;

const definitions = {
  FUNIDAD: {
    kind: 'units', id: 'USEQ', code: 'UCOD',
    text: ['UCOD', 'UDESCR', ...Array.from({ length: 20 }, (_, index) => `UTALLA${index + 11}`)],
    numbers: ['UTIPO', 'UINACTIVO'], decimal: ['UEQUIV'],
  },
  FAG: {
    kind: 'parameters', id: 'AGSEQ', code: 'AGNUM', group: 'AGT',
    text: ['AGTNUM', 'AGNUM', 'AGT', 'AGDESCR'],
    numbers: ['AGTIPO'], decimal: [],
  },
  FFAM: {
    kind: 'families', id: 'FAMSEQ', code: 'FAMNUM', group: 'FAMT',
    text: ['FAMTNUM', 'FAMNUM', 'FAMT', 'FAMDESCR', 'FAMPADRE'],
    numbers: [], decimal: [],
  },
  FALMCAT: {
    kind: 'warehouses', id: 'CATSEQ', code: 'CATALM', company: 'CATMULTICIA',
    text: ['CATALM', 'CATDESCR', 'CATTIPO', 'CATKEY', 'CATUSUARIOS'],
    numbers: ['CATCIA', 'CATMULTICIA'], decimal: [],
  },
} as const;

type Table = keyof typeof definitions;
const markers = /\{\{(funidad|fag|ffam|falmcat)(!)?(?:(:|::)([a-z_][a-z_\d]*))?\}\}/gi;
const descriptions = new Set(['UDESCR', 'AGDESCR', 'FAMDESCR', 'CATDESCR']);

// Derivada. Keeps filtering, joins, and calculations in the consumer's MySQL query.
export function effectiveCatalogRelation(table: Table, overlays: Overlay[], includeArchived = false, postgres = false) {
  const definition = definitions[table];
  const { id, code, text, numbers, decimal } = definition;
  const local = overlays.filter(row => !row.legacy && (includeArchived || !row.deleted));
  const editable = [...text, ...numbers, ...decimal].filter(column => column !== code);
  const legacy = overlays.filter(row => row.legacy && (
    (row.deleted && !includeArchived) || editable.some(column => column in row.fields)
  ));
  if (!legacy.length && !local.length) return { sql: null, values: [] };

  const values: Array<string | number> = [];
  const columns = [id, ...text, ...numbers, ...decimal];
  const changed = new Set<string>(editable.filter(column => legacy.some(row => column in row.fields)));
  const primitive = (column: string, value: CatalogValue) => {
    if (value === null) return 'NULL';
    values.push(typeof value === 'boolean' ? Number(value) : value);
    if (postgres) {
      return text.some(field => field === column) || column === 'identity_code' || column === 'identity_group'
        ? 'CAST(? AS text)' : 'CAST(? AS numeric)';
    }
    // MySQL 5.1 may report a latin1 session while mysql2 binds UTF-8 bytes.
    const decoded = 'CONVERT(CAST(? AS BINARY) USING utf8)';
    if (descriptions.has(column)) return `${decoded} COLLATE utf8_bin`;
    if (text.some(field => field === column) || column === 'identity_code' || column === 'identity_group') {
      return `CONVERT(${decoded} USING macroman) COLLATE macroman_bin`;
    }
    return decimal.some(field => field === column) ? 'CAST(? AS DECIMAL(32,12))' : 'CAST(? AS SIGNED)';
  };
  const select = (fields: ReadonlyArray<readonly [string, CatalogValue]>) =>
    'SELECT ' + fields.map(([column, value]) => `${primitive(column, value)} AS ${column}`).join(',');
  const patches = legacy.map(row => select([
    [id, row.id], ['identity_code', row.code.trim()], ['deleted', row.deleted],
    ...('group' in definition ? [['identity_group', row.group.trim()] as const] : []),
    ...('company' in definition ? [['identity_company', row.company] as const] : []),
    ...[...changed].flatMap(column => [[column, row.fields[column] ?? null], [`set_${column}`, column in row.fields]] as const),
  ])).join(' UNION ALL ');
  const match = [
    `edits.${id}=native.${id}`, `UPPER(edits.identity_code)=UPPER(TRIM(native.${code}))`,
    ...('group' in definition ? [`UPPER(edits.identity_group)=UPPER(TRIM(native.${definition.group}))`] : []),
    ...('company' in definition ? [`edits.identity_company=native.${definition.company}`, "native.CATTIPO=''"] : []),
  ].join(' AND ');
  const patchJoin = patches
    ? ` LEFT JOIN (${patches}) AS edits ON ${match}${includeArchived ? '' : ' WHERE COALESCE(edits.deleted,0)=0'}`
    : '';
  const projection = columns.map(column => {
    const converts = !postgres && descriptions.has(column) && (changed.has(column) || local.length > 0);
    const native = converts ? `CONVERT(native.${column} USING utf8) COLLATE utf8_bin` : `native.${column}`;
    if (changed.has(column)) return `CASE WHEN edits.set_${column}${postgres ? '<>0' : ''} THEN edits.${column} ELSE ${native} END AS ${column}`;
    return converts ? `${native} AS ${column}` : native;
  });
  const additions = local.map(row => select(columns.map(column => [
    column, column === id ? row.id : row.fields[column] ?? (text.some(field => field === column) ? '' : 0),
  ]))).map(sql => ' UNION ALL ' + sql).join('');
  return { sql: `(SELECT ${projection.join(',')} FROM ${table} AS native${patchJoin}${additions})`, values };
}

function placeholders(sql: string) {
  return [...sql.matchAll(/'(?:[^'\\]|\\.|'')*'|"(?:[^"\\]|\\.|"")*"|`[^`]*`|(\?)/g)].filter(match => match[1]).length;
}

// Explicit markers identify table references and preserve each caller's real bind
// order and original native table when there are no applicable web writes.
// The ! marker retains archived references on historical queries.
export async function prepareEffectiveCatalogQuery<T>(source: string, params: readonly T[] = [], postgres = false) {
  const references = [...source.matchAll(markers)];
  const tables = [...new Set(references.map(match => match[1]!.toUpperCase() as Table))];
  const overlays = new Map(await Promise.all(tables.map(async table =>
    [table, await postgresCatalogs.all(definitions[table].kind)] as const)));
  const effective = new Map<string, ReturnType<typeof effectiveCatalogRelation>>();
  const chunks: string[] = [];
  const values: Array<T | string | number> = [];
  let sourceOffset = 0;
  let parameterOffset = 0;
  for (const match of references) {
    const [reference, name, archive, aliasOperator, alias] = match;
    const before = source.slice(sourceOffset, match.index);
    const count = placeholders(before);
    const table = name!.toUpperCase() as Table;
    const mode = table + (archive ?? '');
    const relation = effective.get(mode) ?? effectiveCatalogRelation(table, overlays.get(table)!, Boolean(archive), postgres);
    effective.set(mode, relation);
    const explicitAlias = alias ? `${aliasOperator === '::' ? ' ' : ' AS '}${alias}` : '';
    chunks.push(before, relation.sql ? `${relation.sql}${explicitAlias || ` AS ${name}`}` : `${name}${explicitAlias}`);
    values.push(...params.slice(parameterOffset, parameterOffset + count), ...relation.values);
    sourceOffset = match.index + reference.length;
    parameterOffset += count;
  }
  chunks.push(source.slice(sourceOffset));
  values.push(...params.slice(parameterOffset));
  return { sql: chunks.join(''), values };
}

export async function queryEffectiveCatalog<T extends RowDataPacket[]>(
  sql: string, values: ExecuteValues[] = [], db: Pick<PoolConnection, 'execute'> = legacyMysqlPool, supportsPostgres = false,
) {
  const postgres = supportsPostgres && usePostgresHistory();
  const query = await prepareEffectiveCatalogQuery(sql, values, postgres);
  if (postgres) {
    const safeValues = query.values.map(value => {
      if (value === null || typeof value === 'number' || typeof value === 'string') return value;
      throw new Error('Par?metro inv?lido en el cat?logo efectivo.');
    });
    return [await readHistory(query.sql, safeValues) as T, []] as const;
  }
  return db.execute<T>(query.sql, query.values);
}


