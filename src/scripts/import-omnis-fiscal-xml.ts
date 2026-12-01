import 'dotenv/config';
import pg from 'pg';
import { archiveFiscalXml } from '../shared/infrastructure/datasources/omnis-history/archive-fiscal-xml.js';

try {
  const [action, expectedName, directory, ...extra] = process.argv.slice(2);
  const connectionString = process.env.MEXICO_HISTORY_DATABASE_URL;
  if (action !== '--apply' || !expectedName || !directory || extra.length || !connectionString) {
    throw new Error('Configura MEXICO_HISTORY_DATABASE_URL y ejecuta pnpm history:xml --apply <base-PostgreSQL> <directorio-XML>.');
  }
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 10_000 });
  try {
    await client.connect();
    const { rows: [db] } = await client.query<{ name: string }>('SELECT current_database() AS name');
    if (db?.name !== expectedName) throw new Error('El destino PostgreSQL difiere de la base indicada.');
    const result = await archiveFiscalXml({ query: (sql, values) => client.query(sql, values), release: () => {} }, directory);
    console.log(JSON.stringify(result));
  } finally {
    await client.end();
  }
} catch (error) {
  const message = error instanceof Error && !('code' in error) && error.name === 'Error'
    ? error.message : 'Falló la importación del archivo fiscal.';
  console.error(message);
  process.exitCode = 1;
}
