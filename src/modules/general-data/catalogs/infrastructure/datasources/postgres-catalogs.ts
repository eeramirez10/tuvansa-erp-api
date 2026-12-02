import { createHash } from 'node:crypto';
import { ApplicationError } from '../../../../../shared/domain/errors/application-error.js';
import { ConflictError } from '../../../../../shared/domain/errors/conflict-error.js';
import { connectPostgres, postgresConfigured, type PostgresClient, type PostgresConnectionFactory } from '../../../../../shared/infrastructure/database/postgres-pool.js';
import { migratePostgres } from '../../../../../shared/infrastructure/datasources/postgres-schema.js';
import type { CatalogCommand, CatalogKind, CatalogOverlay, CatalogRecord, CatalogStore } from '../../domain/catalog.js';
import { catalogKinds } from '../../domain/catalog.js';

// Derivada. Las bajas se conservan como marcas para proteger las referencias históricas.
export const catalogMigrations = [{ id: 'general_data_catalogs', sql: `
CREATE SEQUENCE tuvansa.catalog_record_ids START WITH 5000000000 MAXVALUE 9007199254740991;
CREATE TABLE tuvansa.catalog_records (
  kind text NOT NULL CHECK (kind IN ('units','parameters','families','warehouses')),
  id bigint NOT NULL CHECK (id BETWEEN 1 AND 9007199254740991),
  legacy boolean NOT NULL,
  deleted boolean NOT NULL,
  code varchar(6) NOT NULL,
  group_code varchar(1) NOT NULL,
  company smallint NOT NULL CHECK (company BETWEEN 0 AND 255),
  fields jsonb NOT NULL CHECK (jsonb_typeof(fields)='object'),
  revision integer NOT NULL CHECK (revision > 0),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind,id)
);
CREATE UNIQUE INDEX catalog_local_identity ON tuvansa.catalog_records(kind, company, group_code, upper(code)) WHERE NOT legacy;
CREATE TABLE tuvansa.catalog_record_changes (
  kind text NOT NULL,
  id bigint NOT NULL,
  revision integer NOT NULL,
  action text NOT NULL CHECK (action IN ('create','edit','duplicate','remove')),
  source_id bigint,
  fields jsonb NOT NULL,
  actor text NOT NULL,
  changed_at timestamptz NOT NULL,
  PRIMARY KEY (kind,id,revision),
  FOREIGN KEY (kind,id) REFERENCES tuvansa.catalog_records(kind,id)
);
CREATE TABLE tuvansa.catalog_record_requests (
  actor text NOT NULL,
  request_key uuid NOT NULL,
  fingerprint text NOT NULL,
  receipt jsonb NOT NULL,
  PRIMARY KEY (actor,request_key)
);
` }, { id: 'general_data_falmcat_catalogs', sql: `
ALTER TABLE tuvansa.catalog_records DROP CONSTRAINT catalog_records_kind_check;
ALTER TABLE tuvansa.catalog_records ADD CONSTRAINT catalog_records_kind_check
  CHECK (kind IN (${catalogKinds.map(kind => "'" + kind + "'").join(',')}));
` }];

const unavailable = (cause?: unknown) => Object.assign(new ApplicationError(
  'No se pudo consultar o guardar el catálogo. Vuelve a intentar.', 'CATALOG_UNAVAILABLE', 503,
), { cause });
const columns = 'id, legacy, deleted, code, group_code AS "group", company, fields, revision, updated_by AS "updatedBy", updated_at AS "updatedAt"';
type OverlayRow = Omit<CatalogOverlay, 'id' | 'updatedAt'> & { id: string; updatedAt: Date };
const toOverlay = (row: OverlayRow): CatalogOverlay => ({ ...row, id: Number(row.id), updatedAt: row.updatedAt.toISOString() });

export class PostgresCatalogs implements CatalogStore {
  private initialization: Promise<void> | undefined;

  constructor(private readonly connect: PostgresConnectionFactory = () => connectPostgres('movement-types'),
    private readonly configured = postgresConfigured()) {}

  private async useClient<T>(operation: (client: PostgresClient) => Promise<T>) {
    const client = await this.connect();
    try { return await operation(client); }
    finally { client.release(); }
  }

  private async run<T>(operation: (client: PostgresClient) => Promise<T>): Promise<T> {
    if (!this.configured) throw unavailable();
    try {
      this.initialization ??= this.useClient(client => migratePostgres(client, catalogMigrations)).catch(error => {
        this.initialization = undefined;
        throw error;
      });
      await this.initialization;
      return await this.useClient(operation);
    } catch (error) {
      if (error instanceof ApplicationError && error.statusCode < 500) throw error;
      throw unavailable(error);
    }
  }

  private async rows(client: PostgresClient, kind: CatalogKind) {
    const { rows } = await client.query<OverlayRow>(`SELECT ${columns} FROM tuvansa.catalog_records WHERE kind=$1`, [kind]);
    return rows.map(toOverlay);
  }

  all(kind: CatalogKind) {
    if (!this.configured) return Promise.resolve([]);
    return this.useClient(async client => {
      const { rows: [state] } = await client.query<{ present: boolean }>(
        "SELECT to_regclass('tuvansa.catalog_records') IS NOT NULL AS present");
      return state?.present ? this.rows(client, kind) : [];
    }).catch(error => { throw unavailable(error); });
  }

  mutate(kind: CatalogKind, company: number, actor: string, requestKey: string, command: CatalogCommand,
    process: Parameters<CatalogStore['mutate']>[5], result: (overlay: CatalogOverlay) => CatalogRecord) {
    const canonical = 'fields' in command
      ? { ...command, fields: Object.fromEntries(Object.entries(command.fields).sort(([a], [b]) => a.localeCompare(b))) }
      : command;
    const fingerprint = createHash('sha256').update(JSON.stringify([kind, company, canonical])).digest('hex');
    return this.run(async client => {
      await client.query('BEGIN');
      try {
        await client.query('SELECT pg_advisory_xact_lock(715014)');
        const { rows: [prior] } = await client.query<{ fingerprint: string; receipt: CatalogRecord }>(
          'SELECT fingerprint,receipt FROM tuvansa.catalog_record_requests WHERE actor=$1 AND request_key=$2', [actor, requestKey]);
        if (prior) {
          if (prior.fingerprint !== fingerprint) {
            throw new ConflictError('La solicitud ya corresponde a otro cambio.', 'CATALOG_REQUEST_REUSED');
          }
          await client.query('COMMIT');
          return prior.receipt;
        }
        const saved = await process(await this.rows(client, kind));
        if (kind === 'units' && command.action === 'remove') {
          const { rows: [relation] } = await client.query<{ present: boolean }>(
            "SELECT to_regclass('tuvansa.inventory_products') IS NOT NULL AS present");
          if (relation?.present) {
            const { rows: usages } = await client.query(`SELECT 1 FROM tuvansa.inventory_products
              WHERE deleted_at IS NULL AND upper(btrim(document->'unit'->>'code'))=upper($1) LIMIT 1`, [saved.code]);
            if (usages.length) throw new ConflictError('La unidad está ligada a un producto.', 'CATALOG_UNIT_IN_USE');
          }
        }
        const { rows: [row] } = await client.query<OverlayRow>(
          `INSERT INTO tuvansa.catalog_records(kind,id,legacy,deleted,code,group_code,company,fields,revision,updated_by)
           VALUES ($1,COALESCE($2,nextval('tuvansa.catalog_record_ids')),$3,$4,$5,$6,$7,$8,$9,$10)
           ON CONFLICT (kind,id) DO UPDATE SET deleted=excluded.deleted,fields=excluded.fields,revision=excluded.revision,
             updated_by=excluded.updated_by,updated_at=now()
           RETURNING ${columns}`,
          [kind, saved.id, saved.legacy, saved.deleted, saved.code, saved.group, saved.company,
            JSON.stringify(saved.fields), saved.revision, actor],
        );
        if (!row) throw unavailable();
        const overlay = toOverlay(row);
        await client.query(`INSERT INTO tuvansa.catalog_record_changes(kind,id,revision,action,source_id,fields,actor,changed_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [kind, overlay.id, overlay.revision, command.action,
          command.action === 'duplicate' ? command.id : null,
          JSON.stringify(command.action === 'edit' ? command.fields : command.action === 'remove' ? {} : overlay.fields), actor, overlay.updatedAt]);
        const receipt = result(overlay);
        await client.query('INSERT INTO tuvansa.catalog_record_requests(actor,request_key,fingerprint,receipt) VALUES($1,$2,$3,$4)',
          [actor, requestKey, fingerprint, JSON.stringify(receipt)]);
        await client.query('COMMIT');
        return receipt;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      }
    });
  }
}
export const postgresCatalogs = new PostgresCatalogs();

