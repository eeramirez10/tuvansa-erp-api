import { createHash } from 'node:crypto';
import { ApplicationError } from '../../../../../shared/domain/errors/application-error.js';
import { ConflictError } from '../../../../../shared/domain/errors/conflict-error.js';
import {
  connectPostgres, postgresConfigured, type PostgresClient, type PostgresConnectionFactory,
} from '../../../../../shared/infrastructure/database/postgres-pool.js';
import { migratePostgres } from '../../../../../shared/infrastructure/datasources/postgres-schema.js';
import {
  emptyCompanyOverlay, type CompanyOverlay, type CompanySection, type CompanySectionName, type CompanySettingsStore, type CompanyValues,
} from '../../domain/company-settings.js';

// Derivada. Guarda diferencias y un recibo auditable por cada revisión de la compañía México.
export const companySettingsMigrations = [{ id: 'general_data_company_settings', sql: `
CREATE TABLE tuvansa.company_settings (
  company_id smallint PRIMARY KEY CHECK (company_id=1),
  changes jsonb NOT NULL CHECK (jsonb_typeof(changes)='object'),
  revision integer NOT NULL CHECK (revision>0),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE TABLE tuvansa.company_settings_audit (
  company_id smallint NOT NULL REFERENCES tuvansa.company_settings(company_id),
  revision integer NOT NULL CHECK (revision>0),
  section text NOT NULL,
  changes jsonb NOT NULL CHECK (jsonb_typeof(changes)='object'),
  actor text NOT NULL,
  changed_at timestamptz NOT NULL,
  request_key uuid NOT NULL,
  fingerprint text NOT NULL,
  receipt jsonb NOT NULL,
  PRIMARY KEY (company_id, revision),
  UNIQUE (actor, request_key)
);
` }];

const unavailable = (cause?: unknown) => Object.assign(new ApplicationError(
  'No se pudo consultar o guardar la configuración de la empresa. Vuelve a intentar.',
  'COMPANY_SETTINGS_UNAVAILABLE', 503,
), { cause });
type StoredOverlay = Omit<CompanyOverlay, 'updatedAt'> & { updatedAt: Date };

export class PostgresCompanySettings implements CompanySettingsStore {
  private initialization: Promise<void> | undefined;

  constructor(
    private readonly connect: PostgresConnectionFactory = () => connectPostgres('movement-types'),
    private readonly configured = postgresConfigured(),
  ) {}

  private async using<T>(work: (client: PostgresClient) => Promise<T>): Promise<T> {
    const client = await this.connect();
    try { return await work(client); }
    finally { client.release(); }
  }

  private async run<T>(work: (client: PostgresClient) => Promise<T>, initialize = false): Promise<T> {
    if (!this.configured) throw unavailable();
    try {
      if (initialize) {
        this.initialization ??= this.using(client => migratePostgres(client, companySettingsMigrations)).catch(error => {
          this.initialization = undefined;
          throw error;
        });
        await this.initialization;
      }
      return await this.using(work);
    } catch (error) {
      if (error instanceof ApplicationError && error.statusCode < 500) throw error;
      throw unavailable(error);
    }
  }

  private async read(client: PostgresClient): Promise<CompanyOverlay> {
    const { rows: [row] } = await client.query<StoredOverlay>(
      `SELECT changes, revision, updated_by AS "updatedBy", updated_at AS "updatedAt"
         FROM tuvansa.company_settings WHERE company_id=1`);
    return row ? { ...row, updatedAt: row.updatedAt.toISOString() } : { ...emptyCompanyOverlay, changes: {} };
  }

  async load() {
    if (!this.configured) return emptyCompanyOverlay;
    return this.run(async client => {
      const { rows: [schema] } = await client.query<{ present: boolean }>(
        "SELECT to_regclass('tuvansa.company_settings') IS NOT NULL AS present");
      return schema?.present ? this.read(client) : emptyCompanyOverlay;
    });
  }

  save(actor: string, requestKey: string, section: CompanySectionName, revision: number, values: CompanyValues,
    apply: (overlay: CompanyOverlay) => Promise<CompanySection>) {
    const orderedValues = Object.fromEntries(Object.entries(values).sort(([a], [b]) => a.localeCompare(b)));
    const fingerprint = createHash('sha256').update(JSON.stringify({ section, revision, values: orderedValues })).digest('hex');
    return this.run(async client => {
      await client.query('BEGIN');
      try {
        await client.query('SELECT pg_advisory_xact_lock(715011)');
        const { rows: [prior] } = await client.query<{ fingerprint: string; receipt: CompanySection }>(
          'SELECT fingerprint,receipt FROM tuvansa.company_settings_audit WHERE actor=$1 AND request_key=$2', [actor, requestKey]);
        if (prior) {
          if (prior.fingerprint !== fingerprint) {
            throw new ConflictError('Esta clave de solicitud ya corresponde a otro cambio.', 'COMPANY_REQUEST_REUSED');
          }
          await client.query('COMMIT');
          return prior.receipt;
        }

        const overlay = await this.read(client);
        if (overlay.revision !== revision) {
          throw new ConflictError('La empresa cambió. Vuelve a consultarla antes de guardar.', 'COMPANY_REVISION_CONFLICT');
        }

        overlay.revision++;
        overlay.updatedBy = actor;
        const { rows: [clock] } = await client.query<{ at: Date }>('SELECT now() AS at');
        overlay.updatedAt = clock!.at.toISOString();
        const previous = overlay.changes[section] ?? {};
        const receipt = await apply(overlay);
        await client.query(
          `INSERT INTO tuvansa.company_settings(company_id, changes, revision, updated_by, updated_at) VALUES (1,$1,$2,$3,$4)
          ON CONFLICT (company_id) DO UPDATE
          SET changes=excluded.changes, revision=excluded.revision, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
          [JSON.stringify(overlay.changes), overlay.revision, actor, overlay.updatedAt]);
        const audited = Object.fromEntries(Object.entries(overlay.changes[section] ?? {})
          .filter(([key, value]) => previous[key] !== value));
        await client.query(
          `INSERT INTO tuvansa.company_settings_audit(company_id, revision, section, changes, actor, changed_at, request_key, fingerprint, receipt)
             VALUES (1,$1,$2,$3,$4,$5,$6,$7,$8)`,
          [overlay.revision, section, JSON.stringify(audited), actor, overlay.updatedAt, requestKey, fingerprint, JSON.stringify(receipt)]);
        await client.query('COMMIT');
        return receipt;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      }
    }, true);
  }
}

export const postgresCompanySettings = new PostgresCompanySettings();

