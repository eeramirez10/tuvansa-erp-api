import { createHash } from 'node:crypto';
import type { RowDataPacket } from 'mysql2';
import { env } from '../../../../../config/env.js';
import { ApplicationError } from '../../../../../shared/domain/errors/application-error.js';
import { ConflictError } from '../../../../../shared/domain/errors/conflict-error.js';
import { NotFoundError } from '../../../../../shared/domain/errors/not-found-error.js';
import { connectPostgres, type PostgresClient, type PostgresConnectionFactory } from '../../../../../shared/infrastructure/database/postgres-pool.js';
import { migratePostgres } from '../../../../../shared/infrastructure/datasources/postgres-schema.js';
import {
  applyMovementOverlays, matchesLegacyIdentity, mexicoCompany, movementDefaults, newMovementType, normalizeMovementCode,
  type MovementCommand, type MovementOverlay, type MovementStore, type MovementType,
} from '../../domain/movement-type.js';

// Derivada. Guarda diferencias para que los campos no editados sigan leyendo MySQL.
export const movementTypeMigrations = [{ id: 'general_data_movement_types', sql: `
CREATE SEQUENCE tuvansa.movement_type_ids START WITH 5000000000 MAXVALUE 9007199254740991;
CREATE TABLE tuvansa.movement_types (
  id bigint PRIMARY KEY CHECK (id > 0 AND id <= 9007199254740991),
  legacy boolean NOT NULL,
  company smallint NOT NULL CHECK (company=1),
  module smallint NOT NULL CHECK (module BETWEEN 0 AND 255),
  code varchar(2) NOT NULL,
  changes jsonb NOT NULL CHECK (jsonb_typeof(changes)='object'),
  revision integer NOT NULL CHECK (revision > 0),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((legacy AND id <= 2147483647) OR (NOT legacy AND id >= 5000000000))
);
CREATE UNIQUE INDEX movement_type_local_code ON tuvansa.movement_types (company,module,upper(btrim(code))) WHERE NOT legacy;
CREATE TABLE tuvansa.movement_type_changes (
  type_id bigint NOT NULL REFERENCES tuvansa.movement_types(id),
  revision integer NOT NULL,
  action text NOT NULL CHECK (action IN ('create','edit','duplicate')),
  source_id bigint,
  changes jsonb NOT NULL,
  actor text NOT NULL,
  changed_at timestamptz NOT NULL,
  PRIMARY KEY (type_id,revision)
);
CREATE TABLE tuvansa.movement_type_requests (
  actor text NOT NULL,
  request_key uuid NOT NULL,
  fingerprint text NOT NULL,
  receipt jsonb NOT NULL,
  PRIMARY KEY (actor,request_key)
);
` }];

const unavailable = (cause?: unknown) => Object.assign(new ApplicationError(
  'No se pudo consultar o guardar la configuración de tipos de movimiento. Vuelve a intentar.',
  'MOVEMENT_TYPES_UNAVAILABLE', 503,
), { cause });
movementTypeMigrations.push({ id: 'general_data_movement_type_maintenance', sql: `
ALTER TABLE tuvansa.movement_types DROP CONSTRAINT movement_types_company_check,
  ADD CONSTRAINT movement_types_company_check CHECK (company=1 OR (legacy AND company=0)),
  ADD COLUMN removed boolean NOT NULL DEFAULT false CHECK (NOT removed OR NOT legacy);
ALTER TABLE tuvansa.movement_type_changes DROP CONSTRAINT movement_type_changes_action_check,
  ADD CONSTRAINT movement_type_changes_action_check CHECK (action IN ('create','edit','duplicate','remove'));
` });

const columns = 'id, legacy, company, module, code, changes, revision, updated_by AS "updatedBy", updated_at AS "updatedAt"';
type OverlayRow = Omit<MovementOverlay, 'id' | 'updatedAt'> & { id: string; updatedAt: Date };
export type MovementReadScope = { company?: number; modules?: readonly number[]; codes?: readonly string[] };
const toOverlay = (row: OverlayRow): MovementOverlay => ({ ...row, id: Number(row.id), updatedAt: row.updatedAt.toISOString() });

export class PostgresMovementTypes implements MovementStore {
  private initialization: Promise<void> | undefined;

  constructor(private readonly connect: PostgresConnectionFactory = () => connectPostgres('movement-types'),
    private readonly configured = Boolean(env.NEON_DATABASE_URL),
    private readonly readAssignedCodes: () => Promise<string[]> = async () => []) {}

  private async useClient<T>(work: (client: PostgresClient) => Promise<T>): Promise<T> {
    const client = await this.connect();
    try { return await work(client); }
    finally { client.release(); }
  }

  private async run<T>(work: (client: PostgresClient) => Promise<T>): Promise<T> {
    if (!this.configured) throw unavailable();
    try {
      this.initialization ??= this.useClient(client => migratePostgres(client, movementTypeMigrations)).catch(error => {
        this.initialization = undefined;
        throw error;
      });
      await this.initialization;
      return await this.useClient(work);
    } catch (error) {
      if (error instanceof ApplicationError && error.statusCode < 500) throw error;
      throw unavailable(error);
    }
  }

  private async rows(client: PostgresClient, scope: MovementReadScope = {}) {
    const { rows } = await client.query<OverlayRow>(`SELECT ${columns} FROM tuvansa.movement_types
      WHERE NOT removed AND ($1::smallint IS NULL OR company=$1 OR ($1=1 AND company=0 AND legacy))
        AND ($2::smallint[] IS NULL OR module=ANY($2))
        AND ($3::text[] IS NULL OR upper(btrim(code))=ANY($3))`,
    [scope.company ?? null, scope.modules ?? null, scope.codes ?? null]);
    return rows.map(toOverlay);
  }

  async all(scope?: MovementReadScope) {
    return this.configured ? this.run(client => this.rows(client, scope)) : [];
  }

  mutate(actor: string, requestKey: string, command: MovementCommand, readNative: () => Promise<MovementType[]>) {
    const fingerprint = createHash('sha256').update(JSON.stringify(command)).digest('hex');
    return this.run(async client => {
      await client.query('BEGIN');
      try {
        await client.query('SELECT pg_advisory_xact_lock(715010)');
        const { rows: [prior] } = await client.query<{ fingerprint: string; receipt: MovementType }>(
          'SELECT fingerprint,receipt FROM tuvansa.movement_type_requests WHERE actor=$1 AND request_key=$2', [actor, requestKey]);
        if (prior) {
          if (prior.fingerprint !== fingerprint) {
            throw new ConflictError('Esta clave de solicitud ya corresponde a otro cambio.', 'MOVEMENT_REQUEST_REUSED');
          }
          await client.query('COMMIT');
          return prior.receipt;
        }
        const result = await this.save(client, actor, command, await readNative());
        await client.query('INSERT INTO tuvansa.movement_type_requests(actor,request_key,fingerprint,receipt) VALUES ($1,$2,$3,$4)',
          [actor, requestKey, fingerprint, JSON.stringify(result)]);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      }
    });
  }

  private async save(client: PostgresClient, actor: string, command: MovementCommand, native: MovementType[]) {
    const overlays = await this.rows(client);
    const types = applyMovementOverlays(native, overlays);
    const source = command.action === 'create' ? undefined : types.find(row => row.id === command.id);
    if (command.action !== 'create') {
      if (!source) throw new NotFoundError('Tipo de movimiento');
      if (source.revision !== command.revision) {
        throw new ConflictError('El tipo cambió. Vuelve a consultarlo antes de guardar.', 'MOVEMENT_REVISION_CONFLICT');
      }
    }
    if (command.action === 'remove') return this.remove(client, actor, source!, overlays, types);
    const edit = command.action === 'edit';
    const company = edit ? source!.company : mexicoCompany;
    const module = command.action === 'create' ? command.module : source!.module;
    const code = edit ? source!.code : normalizeMovementCode(command.code);
    const sameKey = (type: MovementType) =>
      type.company === mexicoCompany && type.module === module && normalizeMovementCode(type.code) === normalizeMovementCode(code);
    if (!edit) {
      const { rows: [reserved] } = await client.query<{ present: boolean }>(`SELECT EXISTS(
        SELECT 1 FROM tuvansa.movement_types WHERE removed AND company=$1 AND module=$2 AND upper(btrim(code))=$3
      ) AS present`, [company, module, code]);
      if (reserved?.present || types.some(sameKey)) {
        throw new ConflictError('La clave ya existe o fue dada de baja para México en ese módulo.', 'MOVEMENT_CODE_EXISTS');
      }
    }

    const base = edit ? native.find(row => row.id === source!.id) : undefined;
    const previous = edit ? overlays.find(row => row.id === source!.id) : undefined;
    if (previous && !matchesLegacyIdentity(source!, previous)) {
      throw new ConflictError('La identidad del tipo cambió en el origen.', 'MOVEMENT_IDENTITY_CONFLICT');
    }
    const changes = {
      ...(edit ? previous?.changes : source?.settings),
      ...command.settings,
    };
    if (!edit && !(changes.description ?? movementDefaults.description).trim()) {
      throw new ApplicationError('Captura la descripción del tipo de movimiento.', 'MOVEMENT_DESCRIPTION_REQUIRED', 400);
    }
    const revision = edit ? source!.revision + 1 : 1;
    const { rows: [row] } = await client.query<OverlayRow>(
      `INSERT INTO tuvansa.movement_types(id,legacy,company,module,code,changes,revision,updated_by)
       VALUES (COALESCE($1,nextval('tuvansa.movement_type_ids')),$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (id) DO UPDATE SET changes=excluded.changes,revision=excluded.revision,
         updated_by=excluded.updated_by,updated_at=now()
       RETURNING ${columns}`, [edit ? source!.id : null, Boolean(base), company, module, code, JSON.stringify(changes), revision, actor],
    );
    const overlay = toOverlay(row!);
    await client.query(`INSERT INTO tuvansa.movement_type_changes(type_id,revision,action,source_id,changes,actor,changed_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7)`, [
      overlay.id, revision, command.action, command.action === 'duplicate' ? source!.id : null,
      JSON.stringify(edit ? command.settings : changes), actor, overlay.updatedAt,
    ]);
    return base ? applyMovementOverlays([base], [overlay])[0]! : newMovementType(overlay);
  }

  private async remove(client: PostgresClient, actor: string, source: MovementType, overlays: MovementOverlay[], types: MovementType[]) {
    const overlay = overlays.find(row => row.id === source.id && !row.legacy);
    if (!overlay) {
      throw new ConflictError('La ficha de OMNIS se conserva para consultar los documentos históricos.', 'MOVEMENT_NATIVE_REMOVE');
    }
    const code = normalizeMovementCode(source.code);
    const referenced = types.some(row => row.id !== source.id && [
      row.settings.sequenceType, row.settings.convertTo, row.settings.franchiseConvertTo,
      row.settings.businessConvertTo, row.settings.groupConvertTo,
    ].some(reference => normalizeMovementCode(reference) === code));
    const assigned = (await this.readAssignedCodes()).some(reference => normalizeMovementCode(reference) === code);
    if (referenced || assigned || await hasMovementDocuments(client, code)) {
      throw new ConflictError('El tipo de movimiento está asignado o tiene documentos registrados.', 'MOVEMENT_TYPE_IN_USE');
    }
    const { rows: [row] } = await client.query<OverlayRow>(
      `UPDATE tuvansa.movement_types SET removed=true,revision=revision+1,updated_by=$2,updated_at=now()
       WHERE id=$1 RETURNING ${columns}`, [source.id, actor]);
    const removed = toOverlay(row!);
    await client.query(`INSERT INTO tuvansa.movement_type_changes(type_id,revision,action,changes,actor,changed_at)
      VALUES ($1,$2,'remove','{}',$3,$4)`, [removed.id, removed.revision, actor, removed.updatedAt]);
    return newMovementType(removed);
  }
}

const movementDocumentNumbers = [
  ['orders', 'number'], ['sales_remissions', 'number'], ['sales_ticket_conversions', 'number'],
  ['purchase_orders', 'number'], ['purchase_receptions', 'number'],
  ['purchase_expense_documents', 'number'], ['inventory_adjustments', 'document_no'],
  ['inventory_movement_documents', "original_document #>> '{header,document}'"],
] as const;

async function hasMovementDocuments(client: PostgresClient, code: string) {
  const result = await client.query<{ tables: string[] | null }>(
    `SELECT array_agg(tablename::text) AS tables FROM pg_catalog.pg_tables
     WHERE schemaname='tuvansa' AND tablename::text=ANY($1::text[])`, [movementDocumentNumbers.map(([table]) => table)]);
  const existing = new Set(result.rows[0]?.tables ?? []);
  const checks = movementDocumentNumbers.filter(([table]) => existing.has(table))
    .map(([table, number]) => `EXISTS(SELECT 1 FROM tuvansa.${table} WHERE (${number}) ~ $1)`);
  if (!checks.length) return false;
  const { rows: [resultRow] } = await client.query<{ used: boolean }>(
    `SELECT ${checks.join(' OR ')} AS used`, [`^${code}W?[0-9]+$`]);
  return resultRow?.used === true;
}

export const postgresMovementTypes = new PostgresMovementTypes(undefined, undefined, async () => {
  const { queryEffectiveCompany } = await import('../../../company/infrastructure/datasources/effective-company-query.js');
  const [[company]] = await queryEffectiveCompany<(RowDataPacket & { invoiceType: string | null; creditNoteType: string | null })[]>(
    `SELECT CIATMFACT AS "invoiceType", CIATMNC AS "creditNoteType" FROM {{FCIA}} WHERE CIASEQ=1 AND CIAALIAS='TUVANSA' LIMIT 1`,
    [], true);
  return [company?.invoiceType, company?.creditNoteType, env.MEXICO_WEB_SALES_SERIES, env.MEXICO_WEB_SALES_OMNIS_SERIES,
    env.MEXICO_WEB_SALES_REMISSION_OMNIS_SERIES, env.MEXICO_WEB_SALES_INVOICE_OMNIS_SERIES,
    env.MEXICO_WEB_PURCHASE_ORDER_OMNIS_SERIES, env.MEXICO_WEB_PURCHASE_RECEPTION_OMNIS_SERIES]
    .filter((value): value is string => typeof value === 'string' && value.trim() !== '');
});
