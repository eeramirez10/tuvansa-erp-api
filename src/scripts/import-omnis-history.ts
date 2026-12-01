import 'dotenv/config';
import mysql from 'mysql2/promise';
import pg from 'pg';
import { legacyMysqlEnvSchema } from '../config/legacy-mysql-env.js';
import { stageHistory } from '../shared/infrastructure/datasources/omnis-history/stage-history.js';

async function main() {
  const [mode, sourceLabel, targetName, ...extra] = process.argv.slice(2);
  if (mode !== '--apply' || !sourceLabel || !/^[a-zA-Z0-9_.-]{1,64}$/.test(sourceLabel) || !targetName || extra.length) {
    throw new Error('Uso: pnpm history:import --apply <identificador-del-origen> <base-PostgreSQL>');
  }
  const targetUrl = process.env.MEXICO_HISTORY_DATABASE_URL;
  if (!targetUrl) throw new Error('Falta MEXICO_HISTORY_DATABASE_URL para la copia de destino.');
  const source = legacyMysqlEnvSchema.parse(process.env);
  if (!source.LEGACY_DB_HOST || !source.LEGACY_DB_NAME || !source.LEGACY_DB_USER || source.LEGACY_DB_PASSWORD === undefined) {
    throw new Error('Falta la conexión MySQL de lectura para la importación.');
  }
  const target = new pg.Client({ connectionString: targetUrl, connectionTimeoutMillis: 10_000,
    application_name: 'tuvansa-omnis-history-import' });
  const connection = await mysql.createConnection({
    host: source.LEGACY_DB_HOST, port: source.LEGACY_DB_PORT, database: source.LEGACY_DB_NAME,
    user: source.LEGACY_DB_USER, password: source.LEGACY_DB_PASSWORD, dateStrings: true,
    supportBigNumbers: true, bigNumberStrings: true, multipleStatements: false,
    ...(source.LEGACY_DB_SSL ? { ssl: {} } : {}),
  });
  try {
    await target.connect();
    const { rows: [db] } = await target.query<{ name: string }>('SELECT current_database() AS name');
    if (db?.name !== targetName) throw new Error('El destino PostgreSQL difiere de la base indicada.');
    await connection.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    try {
      await connection.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    } catch (error) {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'ER_PARSE_ERROR') throw error;
      // MySQL 5.1 needs a read-only account since it lacks the transaction modifier.
      await connection.query('START TRANSACTION WITH CONSISTENT SNAPSHOT');
    }
    await stageHistory(connection, { query: (sql, values) => target.query(sql, values), release: () => {} }, sourceLabel,
      ({ table, rows }) => console.log(table + ': ' + rows + ' filas cotejadas'));
    console.log('Copia histórica instalada.');
  } finally {
    await Promise.allSettled([connection.end(), target.end()]);
  }
}

try {
  await main();
} catch (error) {
  // Driver errors may contain SQL or values. Use only a sanitized error code.
  const message = error instanceof Error && !('code' in error) && error.name === 'Error'
    ? error.message : 'Falló la importación histórica (' + (error instanceof Error && 'code' in error ? String(error.code) : 'configuración') + ').';
  console.error(message);
  process.exitCode = 1;
}
