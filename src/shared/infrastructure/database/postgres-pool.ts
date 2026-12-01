import pg from 'pg';
import { env } from '../../../config/env.js';
import { ApplicationError } from '../../domain/errors/application-error.js';

export interface PostgresClient {
  query<T extends object = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<{ rows: T[] }>;
  release(): void;
}
export type PostgresConnectionFactory = () => Promise<PostgresClient>;
type PoolName = 'erp' | 'movement-types' | 'history';
const pools = new Map<PoolName, pg.Pool>();

export const postgresConfigured = () => env.NEON_DATABASE_URL !== '';
export const postgresUnavailable = () => new ApplicationError(
  'Configura NEON_DATABASE_URL para habilitar las escrituras en PostgreSQL.', 'POSTGRES_NOT_CONFIGURED', 503);

export const connectPostgres = async (name: PoolName = 'erp'): Promise<PostgresClient> => {
  if (!postgresConfigured()) throw postgresUnavailable();
  let pool = pools.get(name);
  if (!pool) {
    let url: URL;
    try { url = new URL(env.NEON_DATABASE_URL); }
    catch { throw new ApplicationError('NEON_DATABASE_URL no es una URL PostgreSQL válida.', 'POSTGRES_CONFIG_INVALID', 503); }
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || url.pathname.length < 2) {
      throw new ApplicationError('NEON_DATABASE_URL debe usar postgres:// o postgresql://.', 'POSTGRES_CONFIG_INVALID', 503);
    }
    // Preserve the current strict TLS behavior when pg adopts libpq semantics for these aliases.
    if (['prefer', 'require', 'verify-ca'].includes(url.searchParams.get('sslmode') ?? '')) {
      url.searchParams.set('sslmode', 'verify-full');
    }
    // Keep the URL private; only its in-memory TLS mode is normalized.
    // Posting transactions can consult the movement catalog while holding an ERP connection.
    pool = new pg.Pool({ connectionString: url.toString(), max: name === 'erp' ? 5 : 2, connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000, application_name: 'tuvansa-erp-api' });
    pool.on('error', () => console.error('PostgreSQL: conexión inactiva interrumpida.'));
    pools.set(name, pool);
  }
  const client = await pool.connect();
  return { query: (sql, values) => client.query(sql, values), release: () => client.release() };
};

export async function closePostgresPool(): Promise<void> {
  const current = [...pools.values()];
  pools.clear();
  await Promise.all(current.map(pool => pool.end()));
}
