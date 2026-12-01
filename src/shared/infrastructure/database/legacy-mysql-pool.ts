import mysql, { type Pool } from 'mysql2/promise';
import { env as appEnv } from '../../../config/env.js';
import { ApplicationError } from '../../domain/errors/application-error.js';
import { legacyMysqlEnvSchema } from '../../../config/legacy-mysql-env.js';

const env = legacyMysqlEnvSchema.parse(process.env);

const requireValue = (value: string | undefined, variable: string): string => {
  if (value === undefined || value === '') {
    throw new Error(`Falta configurar ${variable}`);
  }

  return value;
};

const openPool = () => mysql.createPool({
  host: requireValue(env.LEGACY_DB_HOST, 'LEGACY_DB_HOST'),
  port: env.LEGACY_DB_PORT,
  user: requireValue(env.LEGACY_DB_USER, 'LEGACY_DB_USER'),
  password: requireValue(env.LEGACY_DB_PASSWORD, 'LEGACY_DB_PASSWORD'),
  database: requireValue(env.LEGACY_DB_NAME, 'LEGACY_DB_NAME'),
  ...(env.LEGACY_DB_SSL ? { ssl: {} } : {}),
  waitForConnections: true,
  connectionLimit: 10,
  maxIdle: 10,
  idleTimeout: 60_000,
  queueLimit: 0,
  enableKeepAlive: true,
  decimalNumbers: true,
  dateStrings: true,
  multipleStatements: false,
});

const disabled = async (): Promise<never> => {
  throw new ApplicationError('La consulta requiere un adaptador del hist?rico en PostgreSQL.',
    'HISTORY_ADAPTER_NOT_AVAILABLE', 503);
};

export const legacyMysqlPool: Pick<Pool, 'query' | 'execute' | 'getConnection' | 'end'> =
  appEnv.ERP_HISTORY_SOURCE === 'postgres'
    ? { query: disabled, execute: disabled, getConnection: disabled, end: async () => {} }
    : openPool();
