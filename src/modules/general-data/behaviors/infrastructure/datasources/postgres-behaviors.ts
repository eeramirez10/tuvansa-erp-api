import { ApplicationError } from '../../../../../shared/domain/errors/application-error.js';
import { ConflictError } from '../../../../../shared/domain/errors/conflict-error.js';
import { migratePostgres } from '../../../../../shared/infrastructure/datasources/postgres-schema.js';
import {
  connectPostgres, postgresConfigured, postgresUnavailable, type PostgresClient,
  type PostgresConnectionFactory,
} from '../../../../../shared/infrastructure/database/postgres-pool.js';
import type { BehaviorCatalogStore, WebBehaviorSetting, WebBehaviorStore } from '../../domain/behavior.js';

const stale = (message = 'El comportamiento cambió. Vuelve a consultarlo antes de guardar.') =>
  new ConflictError(message, 'BEHAVIOR_REVISION_CONFLICT');
const behaviorAuditTable = 'tuvansa.behavior_catalog_audit';

function requestKeyMigration(id: string, table: string, perPosition = false) {
  return {
    id: id + '_requests',
    sql: `ALTER TABLE ${table} ADD COLUMN request_key uuid;
      CREATE UNIQUE INDEX ON ${table}(${perPosition ? 'position,' : ''}changed_by,request_key) WHERE request_key IS NOT NULL;`,
  };
}

async function replaySetting(client: PostgresClient, table: string, actor: string, revision: number,
  override: boolean | null, requestKey: string | undefined, position?: number) {
  if (!requestKey) return undefined;
  const params = position === undefined ? [actor, requestKey] : [actor, requestKey, position];
  const { rows: [saved] } = await client.query<WebBehaviorSetting>(
    `SELECT revision,enabled AS override FROM ${table} WHERE changed_by=$1 AND request_key=$2
      ${position === undefined ? '' : 'AND position=$3'}`, params);
  if (saved && (saved.revision !== revision + 1 || saved.override !== override)) {
    throw new ConflictError('La solicitud ya corresponde a otro cambio.', 'BEHAVIOR_REQUEST_REUSED');
  }
  return saved;
}

const settings = {
  salesDiscount: {
    migration: 'mexico_web_sales_discount_behavior',
    table: 'tuvansa.sales_discount_behavior_audit',
    lock: 'mexico-web-sales-discount',
  },
  receiveConfirmedPurchaseOrder: {
    migration: 'mexico_web_receive_confirmed_purchase_order_behavior',
    table: 'tuvansa.receive_confirmed_purchase_order_behavior_audit',
    lock: 'mexico-web-receive-confirmed-purchase-order',
  },
  purchaseOrderRetention: {
    migration: 'mexico_web_purchase_order_retention_behavior',
    table: 'tuvansa.purchase_order_retention_behavior_audit',
    lock: 'mexico-web-purchase-order-retention',
  },
} as const;

class PostgresWebBehavior implements WebBehaviorStore {
  private initialization?: Promise<void>;

  constructor(private readonly setting: typeof settings[keyof typeof settings],
    private readonly connect: PostgresConnectionFactory = () => connectPostgres('movement-types'),
    private readonly configured = postgresConfigured) {}

  private async using<T>(work: (client: PostgresClient) => Promise<T>) {
    let client: PostgresClient | undefined;
    try {
      client = await this.connect();
      return await work(client);
    } catch (error) {
      if (error instanceof ApplicationError) throw error;
      throw new ApplicationError('No se pudo consultar o guardar el comportamiento web.', 'BEHAVIOR_SETTINGS_UNAVAILABLE', 503);
    } finally {
      client?.release();
    }
  }

  private initialize() {
    const { migration, table } = this.setting;
    return this.initialization ??= this.using(client => migratePostgres(client, [{
      id: migration, sql: `CREATE TABLE ${table} (
        revision integer PRIMARY KEY CHECK (revision > 0),
        enabled boolean,
        changed_by text NOT NULL,
        changed_at timestamptz NOT NULL DEFAULT now()
      );`,
    }, requestKeyMigration(migration, table)])).catch(error => {
      delete this.initialization;
      throw error;
    });
  }

  private async read(client: PostgresClient): Promise<WebBehaviorSetting> {
    const { rows: [row] } = await client.query<WebBehaviorSetting>(
      `SELECT revision, enabled AS override FROM ${this.setting.table} ORDER BY revision DESC LIMIT 1`);
    return row ?? { revision: 0, override: null };
  }

  async load() {
    if (!this.configured()) return { revision: 0, override: null };
    await this.initialize();
    return this.using(client => this.read(client));
  }

  async assertRevision(client: PostgresClient, revision: number,
    staleMessage = 'El comportamiento cambió. Vuelve a consultarlo antes de guardar.') {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [this.setting.lock]);
    if ((await this.read(client)).revision !== revision) {
      throw stale(staleMessage);
    }
  }

  async save(actor: string, revision: number, override: boolean | null, requestKey?: string) {
    if (!this.configured()) throw postgresUnavailable();
    await this.initialize();
    return this.using(async client => {
      await client.query('BEGIN');
      try {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [this.setting.lock]);
        let next = await replaySetting(client, this.setting.table, actor, revision, override, requestKey);
        if (!next) {
          if ((await this.read(client)).revision !== revision) throw stale();
          next = { revision: revision + 1, override };
          await client.query(
            `INSERT INTO ${this.setting.table}(revision,enabled,changed_by,request_key) VALUES ($1,$2,$3,$4)`,
            [next.revision, override, actor, requestKey ?? null],
          );
        }
        await client.query('COMMIT');
        return next;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      }
    });
  }
}

export const salesDiscountBehavior = new PostgresWebBehavior(settings.salesDiscount);
export const receiveConfirmedPurchaseOrderBehavior = new PostgresWebBehavior(settings.receiveConfirmedPurchaseOrder);
export const purchaseOrderRetentionBehavior = new PostgresWebBehavior(settings.purchaseOrderRetention);

export class PostgresBehaviorCatalog implements BehaviorCatalogStore {
  private initialization: Promise<void> | undefined;

  constructor(private readonly connect: PostgresConnectionFactory = () => connectPostgres('movement-types'),
    private readonly configured = postgresConfigured) {}

  private async useClient<T>(work: (client: PostgresClient) => Promise<T>): Promise<T> {
    let client: PostgresClient | undefined;
    try {
      client = await this.connect();
      return await work(client);
    } catch (error) {
      if (error instanceof ApplicationError) throw error;
      throw new ApplicationError('No se pudo consultar o guardar el comportamiento web.', 'BEHAVIOR_SETTINGS_UNAVAILABLE', 503);
    } finally {
      client?.release();
    }
  }

  async load() {
    if (!this.configured()) return new Map<number, WebBehaviorSetting>();
    return this.useClient(async client => {
      const { rows: [schema] } = await client.query<{ present: boolean }>(
        "SELECT to_regclass('tuvansa.behavior_catalog_audit') IS NOT NULL AS present");
      if (!schema?.present) return new Map<number, WebBehaviorSetting>();
      const { rows } = await client.query<WebBehaviorSetting & { position: number }>(
        `SELECT DISTINCT ON (position) position,revision,enabled AS override
         FROM tuvansa.behavior_catalog_audit ORDER BY position,revision DESC`);
      return new Map(rows.map(({ position, ...setting }) => [position, setting]));
    });
  }

  async save(position: number, actor: string, revision: number, override: boolean | null, requestKey?: string) {
    if (!this.configured()) throw postgresUnavailable();
    this.initialization ??= this.useClient(client => migratePostgres(client, [{
      id: 'general_data_behavior_catalog',
      sql: `CREATE TABLE tuvansa.behavior_catalog_audit (
        position smallint NOT NULL CHECK (position BETWEEN 1 AND 121 AND position NOT IN (5,68,109)),
        revision integer NOT NULL CHECK (revision > 0),
        enabled boolean,
        changed_by text NOT NULL,
        changed_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (position,revision)
      );`,
    }, requestKeyMigration('general_data_behavior_catalog', behaviorAuditTable, true)])).catch(error => {
      this.initialization = undefined;
      throw error;
    });
    await this.initialization;
    return this.useClient(async client => {
      await client.query('BEGIN');
      try {
        await client.query('SELECT pg_advisory_xact_lock(715015,$1)', [position]);
        let saved = await replaySetting(client, behaviorAuditTable, actor, revision, override, requestKey, position);
        if (!saved) {
          const { rows } = await client.query<WebBehaviorSetting>(
            `INSERT INTO tuvansa.behavior_catalog_audit(position,revision,enabled,changed_by,request_key)
             SELECT $1,$2::integer+1,$3,$4,$5
             WHERE $2::integer=COALESCE((SELECT max(revision) FROM tuvansa.behavior_catalog_audit WHERE position=$1),0)
             ON CONFLICT DO NOTHING RETURNING revision,enabled AS override`, [position, revision, override, actor, requestKey ?? null],
          );
          saved = rows[0];
          if (!saved) throw stale();
        }
        await client.query('COMMIT');
        return saved;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      }
    });
  }
}

export const postgresBehaviorCatalog = new PostgresBehaviorCatalog();
