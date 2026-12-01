import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import type { PostgresClient } from '../../database/postgres-pool.js';
import { incomingHistorySchema } from './history-tables.js';

interface BalanceProjection {
  label: string;
  by: string[];
  amounts?: string[];
  where?: string;
}

const projections: Readonly<Record<string, readonly BalanceProjection[]>> = {
  fpenc: [{ label: 'pedidos por multicía, tipo y año', by: ['pemulticia', 'pespedido', 'SUBSTRING(pefecha,1,4)'],
    amounts: ['pecant', 'pepzas'] }],
  fdoc: [{ label: 'documentos por multicía, tipo y año', by: ['dmulticia', 'UPPER(TRIM(ditipmv))', 'SUBSTRING(dfecha,1,4)'],
    amounts: ['dcant', 'dpzas'] }],
  fax: [
    { label: 'auxiliar de clientes por tipo', by: ['cliseq', 'UPPER(TRIM(atipmv))'], where: 'cliseq>0', amounts: ['acant'] },
    { label: 'auxiliar de proveedores por tipo', by: ['prvseq', 'UPPER(TRIM(atipmv))'], where: 'prvseq>0', amounts: ['acant'] },
  ],
  falm: [{ label: 'inventario por producto y almacén', by: ['iseq', 'UPPER(TRIM(almnum))'], amounts: ['almcant'] }],
  flotes: [{ label: 'inventario por producto, almacén y lote', by: ['iseq', 'UPPER(TRIM(loalm))', 'loseq'], amounts: ['locant'] }],
  fbanmov: [{ label: 'auxiliar de bancos por cuenta y año', by: ['bseq', 'SUBSTRING(bafecha,1,4)'], amounts: ['baimpor', 'baimporneg'] }],
  fpoliza: [{ label: 'pólizas por multicía y año', by: ['pocia', 'SUBSTRING(pofecha,1,4)'] }],
};

function query(projection: BalanceProjection, table: string, textType: 'text' | 'CHAR') {
  const groups = projection.by.map((column, index) => 'CAST(' + column + ' AS ' + textType + ') AS key' + index);
  const amounts = (projection.amounts ?? []).map((column, index) =>
    'CAST(COALESCE(SUM(' + column + '),0) AS ' + textType + ') AS amount' + index);
  return 'SELECT ' + [...groups, ...amounts, 'CAST(COUNT(*) AS ' + textType + ') AS records'].join(',') +
    ' FROM ' + table + (projection.where ? ' WHERE ' + projection.where : '') + ' GROUP BY ' + projection.by.join(',');
}

const decimal = (value: string) => value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value;

function groupValue(row: Record<string, string | null>, projection: BalanceProjection) {
  const key = JSON.stringify(projection.by.map((_column, index) => row['key' + index]));
  const amounts = (projection.amounts ?? []).map((_column, index) => decimal(row['amount' + index] ?? ''));
  return { key, value: JSON.stringify([row.records, ...amounts]) };
}

export async function reconcileBalances(
  source: Pick<PoolConnection, 'query'>, client: PostgresClient, table: string, nativeTable: string,
) {
  const result: Record<string, number> = {};
  for (const projection of projections[table] ?? []) {
    const [nativeRows] = await source.query<(RowDataPacket & Record<string, string | null>)[]>(query(projection, nativeTable, 'CHAR'));
    const { rows } = await client.query<Record<string, string | null>>(query(projection, incomingHistorySchema + '.' + table, 'text'));
    const expected = new Map(nativeRows.map(row => {
      const { key, value } = groupValue(row, projection);
      return [key, value];
    }));
    if (expected.size !== rows.length || rows.some(row => {
      const { key, value } = groupValue(row, projection);
      return expected.get(key) !== value;
    })) {
      throw new Error('No concilió el agrupamiento de ' + projection.label + '.');
    }
    result[projection.label] = rows.length;
  }
  return result;
}
