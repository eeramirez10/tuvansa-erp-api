import { ApplicationError } from '../../../../../shared/domain/errors/application-error.js';
import { ConflictError } from '../../../../../shared/domain/errors/conflict-error.js';
import { migratePostgres } from '../../../../../shared/infrastructure/datasources/postgres-schema.js';
import {
  connectPostgres, postgresConfigured, postgresUnavailable, type PostgresClient,
  type PostgresConnectionFactory,
} from '../../../../../shared/infrastructure/database/postgres-pool.js';
import type { BehaviorCatalogStore, WebBehaviorSetting, WebBehaviorStore } from '../../domain/behavior.js';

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
    }])).catch(error => {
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
      throw new ConflictError(staleMessage, 'BEHAVIOR_REVISION_CONFLICT');
    }
  }

  async save(actor: string, revision: number, override: boolean | null) {
    if (!this.configured()) throw postgresUnavailable();
    await this.initialize();
    return this.using(async client => {
      await client.query('BEGIN');
      try {
        await this.assertRevision(client, revision);
        const next = { revision: revision + 1, override };
        await client.query(
          `INSERT INTO ${this.setting.table}(revision,enabled,changed_by) VALUES ($1,$2,$3)`,
          [next.revision, override, actor],
        );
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

  async save(position: number, actor: string, revision: number, override: boolean | null) {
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
    }])).catch(error => {
      this.initialization = undefined;
      throw error;
    });
    await this.initialization;
    return this.useClient(async client => {
      const { rows: [saved] } = await client.query<WebBehaviorSetting>(
        `INSERT INTO tuvansa.behavior_catalog_audit(position,revision,enabled,changed_by)
         SELECT $1,$2::integer+1,$3,$4
         WHERE $2::integer=COALESCE((SELECT max(revision) FROM tuvansa.behavior_catalog_audit WHERE position=$1),0)
         ON CONFLICT DO NOTHING RETURNING revision,enabled AS override`, [position, revision, override, actor],
      );
      if (!saved) throw new ConflictError('El comportamiento cambió. Vuelve a consultarlo antes de guardar.', 'BEHAVIOR_REVISION_CONFLICT');
      return saved;
    });
  }
}

export const postgresBehaviorCatalog = new PostgresBehaviorCatalog();
