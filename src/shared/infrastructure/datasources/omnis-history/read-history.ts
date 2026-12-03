import type { RowDataPacket } from 'mysql2/promise';
import { env } from '../../../../config/env.js';
import { legacyMysqlPool } from '../../database/legacy-mysql-pool.js';
import { connectPostgres, type PostgresConnectionFactory } from '../../database/postgres-pool.js';

type SqlValue = string | number | null;

export const usePostgresHistory = () => env.ERP_HISTORY_SOURCE === 'postgres';

/**
 * Reads shared SQL for the two representations. Callers choose expressions
 * where dialects differ and supply positional placeholders in SQL they own.
 * PostgreSQL resolves identically named native tables in omnis_history.
 */
export async function readHistory<T extends object>(
  sql: string, values: SqlValue[] = [], connect: PostgresConnectionFactory = () => connectPostgres('history'),
): Promise<T[]> {
  if (!usePostgresHistory()) {
    const [rows] = await legacyMysqlPool.execute<Array<RowDataPacket & T>>(sql, values);
    return rows;
  }
  let parameter = 0;
  const statement = sql.replace(/\?/g, () => '$' + ++parameter);
  if (parameter !== values.length) throw new Error('Número de parámetros SQL inválido.');
  const client = await connect();
  try {
    await client.query('BEGIN READ ONLY');
    await client.query('SET LOCAL search_path TO pg_catalog, omnis_history');
    const { rows } = await client.query<T>(statement, values);
    await client.query('COMMIT');
    return rows;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export function historyNumbers<T extends object>(
  row: T, keys: readonly (keyof T)[], { preserveNull = false } = {},
): T {
  if (!usePostgresHistory()) return row;
  return { ...row, ...Object.fromEntries(keys.map(key => [key, preserveNull && row[key] === null ? null : Number(row[key] ?? 0)])) };
}
