import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { PostgresClient } from '../../database/postgres-pool.js';
import { assertHistoryCollisions } from './history-collisions.js';
import { reconcileBalances } from './reconcile-balances.js';
import {
  fygKeys, historySchema, historyTables, historyTotals, importColumn, incomingHistorySchema,
} from './history-tables.js';

interface Column extends RowDataPacket {
  tableName: string;
  columnName: string;
  dataType: string;
  precision: number | null;
  scale: number | null;
  key: string;
  engine: string;
}

export interface HistoryTableResult {
  table: string;
  rows: string;
  totals: Record<string, string>;
  reconciledGroups: Record<string, number>;
}

type MySqlSnapshot = Pick<PoolConnection, 'query' | 'execute'>;

export const pgIdentifier = (name: string) => '"' + name.replace(/"/g, '""') + '"';
const mysqlIdentifier = (name: string) => String.fromCharCode(96) + name.replace(/[^a-zA-Z0-9_]/g, '') + String.fromCharCode(96);

function sqlType(column: Column) {
  switch (column.dataType.toLowerCase()) {
    case 'tinyint':
    case 'smallint':
    case 'mediumint':
    case 'int':
    case 'integer':
    case 'bigint':
    case 'year':
      // bigint and unsigned identifiers must retain every decimal digit.
      return 'numeric(20,0)';
    case 'decimal':
    case 'numeric': {
      const precision = Number(column.precision);
      const scale = Number(column.scale);
      if (column.precision === null || column.scale === null || !Number.isInteger(precision) || !Number.isInteger(scale) ||
          precision < 1 || precision > 65 || scale < 0 || scale > precision) {
        throw new Error('Tipo decimal inválido en ' + column.tableName + '.' + column.columnName);
      }
      return 'numeric(' + precision + ',' + scale + ')';
    }
    case 'float': return 'real';
    case 'double': return 'double precision';
    case 'binary':
    case 'varbinary':
    case 'tinyblob':
    case 'blob':
    case 'mediumblob':
    case 'longblob':
      return 'bytea';
    case 'varchar':
    case 'char':
    case 'tinytext':
    case 'text':
    case 'mediumtext':
    case 'longtext':
    case 'enum':
    case 'set':
    case 'date':
    case 'datetime':
    case 'timestamp':
    case 'time':
      // Older OMNIS data also contains zero and sentinel dates.
      return 'text';
    default:
      throw new Error('Tipo no admitido en ' + column.tableName + '.' + column.columnName + ': ' + column.dataType);
  }
}

async function columnsOf(source: MySqlSnapshot) {
  const [metadata] = await source.query<Column[]>(
    'SELECT TABLE_NAME AS tableName, COLUMN_NAME AS columnName, DATA_TYPE AS dataType, ' +
    'NUMERIC_PRECISION AS ' + mysqlIdentifier('precision') + ', NUMERIC_SCALE AS scale, COLUMN_KEY AS ' + mysqlIdentifier('key') +
    ', ENGINE AS engine FROM INFORMATION_SCHEMA.COLUMNS JOIN INFORMATION_SCHEMA.TABLES ' +
    'USING (TABLE_SCHEMA,TABLE_NAME) WHERE TABLE_SCHEMA=DATABASE() AND LOWER(TABLE_NAME) IN (?) ' +
    'ORDER BY TABLE_NAME, ORDINAL_POSITION', [historyTables],
  );
  return metadata;
}

function scope(table: string): { where: string; values: string[] } {
  if (table !== 'fyg') return { where: '', values: [] };
  return {
    where: 'WHERE (YGKEY IN (' + fygKeys.map(() => '?').join(',') + ') ' +
      "OR LEFT(YGKEY,10)='EMP_LTD_P_' OR LEFT(YGKEY,8)='AdPpRdM_' OR LEFT(YGKEY,3)='Li~')",
    values: fygKeys,
  };
}

async function stageTable(source: MySqlSnapshot, target: PostgresClient, table: string, metadata: Column[]) {
  const columns = metadata.filter(col => col.tableName.toLowerCase() === table && importColumn(table, col.columnName));
  const nativeTable = columns[0]?.tableName;
  const [key, ...otherKeys] = columns.filter(col => col.key === 'PRI');
  if (!nativeTable || !key || otherKeys.length || columns[0]?.engine !== 'InnoDB') {
    throw new Error('Se requiere una tabla InnoDB con clave primaria simple: ' + table);
  }

  const destination = incomingHistorySchema + '.' + table;
  const columnNames = columns.map(col => pgIdentifier(col.columnName.toLowerCase()));
  const sourceNames = columns.map(col => mysqlIdentifier(col.columnName));
  const types = columns.map(sqlType);
  await target.query('CREATE TABLE ' + destination + '(' +
    columnNames.map((name, index) => name + ' ' + types[index] + (columns[index] === key ? ' PRIMARY KEY' : '')).join(',') + ')');

  const { where, values } = scope(table);
  const nativeKey = mysqlIdentifier(key.columnName);
  const nativeName = mysqlIdentifier(nativeTable);
  const batchSize = 400;
  let lastId: number | string | undefined;
  let rows = 0n;
  while (true) {
    const after = lastId === undefined ? '' : (where ? ' AND ' : ' WHERE ') + nativeKey + ' > ?';
    const [batch] = await source.execute<RowDataPacket[]>(
      'SELECT ' + sourceNames.join(',') + ' FROM ' + nativeName + ' ' + where + after +
      ' ORDER BY ' + nativeKey + ' LIMIT ' + batchSize,
      lastId === undefined ? values : [...values, lastId],
    );
    if (!batch.length) break;
    const data = batch.map(row => columns.map(({ columnName }, index) => {
      const value: unknown = row[columnName];
      // Encode bytea as hex. JSON keeps decimal strings exact until PostgreSQL casts each cell.
      return types[index] === 'bytea' && Buffer.isBuffer(value) ? '\\x' + value.toString('hex') : value;
    }));
    const projection = columnNames.map((_name, index) => '(record->>' + index + ')::' + types[index]);
    await target.query('INSERT INTO ' + destination + '(' + columnNames.join(',') + ') SELECT ' +
      projection.join(',') + ' FROM jsonb_array_elements($1::jsonb) AS record', [JSON.stringify(data)]);
    const next: unknown = batch.at(-1)?.[key.columnName];
    if (typeof next !== 'number' && typeof next !== 'string') throw new Error('Clave inválida en ' + table);
    lastId = next;
    rows += BigInt(batch.length);
    if (batch.length < batchSize) break;
  }

  const fields = historyTotals[table] ?? [];
  const aliases = fields.map((_col, index) => 'total' + index);
  const nativeTotals = fields.map((col, index) => ',CAST(COALESCE(SUM(' + mysqlIdentifier(col) + '),0) AS CHAR) AS ' + aliases[index]);
  const [[expected]] = await source.execute<RowDataPacket[]>(
    'SELECT CAST(COUNT(*) AS CHAR) AS ' + mysqlIdentifier('rows') + nativeTotals.join('') + ' FROM ' + nativeName + ' ' + where, values,
  );
  if (!expected || String(rows) !== expected.rows) throw new Error('El conteo del origen no concilió para ' + table);
  const totals = aliases.map(alias => String(expected[alias]));
  const targetTotals = fields.map((col, index) => ' AND COALESCE(SUM(' + pgIdentifier(col) + '),0) = $' + (index + 2) + '::numeric');
  const { rows: [actual] } = await target.query<{ reconciled: boolean }>(
    'SELECT COUNT(*) = $1::bigint' + targetTotals.join('') + ' AS reconciled FROM ' + destination, [String(rows), ...totals],
  );
  if (!actual?.reconciled) throw new Error('PostgreSQL no concilió para ' + table);
  return {
    table, rows: String(rows), totals: Object.fromEntries(fields.map((field, index) => [field, totals[index]!])),
    reconciledGroups: await reconcileBalances(source, target, table, nativeName),
  };
}

const readIndexes: Readonly<Record<string, readonly string[]>> = {
  fcli: ['clicia, clicod'], fprv: ['prvmulticia, prvcod'], fyg: ['ygkey'],
  fpenc: ['penum', 'pemulticia, pefecha'], fplin: ['peseq'],
  fdoc: ['dnum', 'dmulticia, dfecha', 'cliseq', 'prvseq'], fax: ['dseq', 'cliseq', 'prvseq', 'baseq'],
  faxinv: ['dseq', 'iseq'], fcoment: ['comseqfact'], finv: ['icod'], falm: ['iseq, almnum'], flotes: ['iseq, loalm'],
  fbanmov: ['bseq, poseq', 'poseq'], fpoliza: ['ponum', 'pocia, pofecha'],
  fxml: ['xmluuid', 'xmldnum'], fhelp: ['hkey'],
};

export async function stageHistory(source: MySqlSnapshot, target: PostgresClient, sourceLabel: string,
  onTable: (result: HistoryTableResult) => void = () => {}) {
  const metadata = await columnsOf(source);
  await target.query('BEGIN');
  try {
    await target.query('SELECT pg_advisory_xact_lock(715008)');
    // A schema name conflict or an external dependency aborts the transaction.
    await target.query('CREATE SCHEMA ' + incomingHistorySchema);
    const reports: HistoryTableResult[] = [];
    for (const table of historyTables) {
      const report = await stageTable(source, target, table, metadata);
      reports.push(report);
      onTable(report);
      for (const index of readIndexes[table] ?? []) {
        await target.query('CREATE INDEX ON ' + incomingHistorySchema + '.' + table + '(' + index + ')');
      }
    }
    await assertHistoryCollisions(target);
    await target.query('CREATE TABLE ' + incomingHistorySchema +
      '.snapshot (source text NOT NULL, captured_at timestamptz NOT NULL DEFAULT now(), report jsonb NOT NULL)');
    await target.query('INSERT INTO ' + incomingHistorySchema + '.snapshot(source, report) VALUES ($1,$2)', [
      sourceLabel, JSON.stringify(reports),
    ]);
    const { rows: [active] } = await target.query<{ present: boolean }>(
      'SELECT to_regnamespace($1) IS NOT NULL AS present', [historySchema],
    );
    if (active?.present) {
      const { rows: [previous] } = await target.query<{ source: string }>('SELECT source FROM ' + historySchema + '.snapshot');
      if (previous?.source !== sourceLabel) throw new Error('La copia existente corresponde a otro origen.');
      for (const table of [...historyTables, 'snapshot']) await target.query('DROP TABLE ' + historySchema + '.' + table);
      await target.query('DROP SCHEMA ' + historySchema);
    }
    await target.query('ALTER SCHEMA ' + incomingHistorySchema + ' RENAME TO ' + historySchema);
    await target.query('COMMIT');
    return reports;
  } catch (error) {
    await target.query('ROLLBACK').catch(() => {});
    throw error;
  }
}
