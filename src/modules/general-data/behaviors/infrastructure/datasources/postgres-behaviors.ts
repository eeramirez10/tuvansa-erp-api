import { ApplicationError } from '../../../../../shared/domain/errors/application-error.js';
import { ConflictError } from '../../../../../shared/domain/errors/conflict-error.js';
import { migratePostgres } from '../../../../../shared/infrastructure/datasources/postgres-schema.js';
import {
  connectPostgres, postgresConfigured, postgresUnavailable, type PostgresClient,
  type PostgresConnectionFactory,
} from '../../../../../shared/infrastructure/database/postgres-pool.js';
import type { SalesDiscountBehavior, SalesDiscountBehaviorStore } from '../../domain/behavior.js';

// Derived web-only configuration. Each revision records the value and its author.
const migrations = [{ id: 'mexico_web_sales_discount_behavior', sql: `
CREATE TABLE tuvansa.sales_discount_behavior_audit (
  revision integer PRIMARY KEY CHECK (revision > 0),
  enabled boolean,
  changed_by text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);
` }];

export class PostgresSalesDiscountBehavior implements SalesDiscountBehaviorStore {
  private initialization?: Promise<void>;

  constructor(private readonly connect: PostgresConnectionFactory = () => connectPostgres('movement-types'),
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
    return this.initialization ??= this.using(client => migratePostgres(client, migrations)).catch(error => {
      delete this.initialization;
      throw error;
    });
  }

  private async read(client: PostgresClient): Promise<SalesDiscountBehavior> {
    const { rows: [row] } = await client.query<SalesDiscountBehavior>(
      'SELECT revision, enabled AS override FROM tuvansa.sales_discount_behavior_audit ORDER BY revision DESC LIMIT 1');
    return row ?? { revision: 0, override: null };
  }

  async load() {
    if (!this.configured()) return { revision: 0, override: null };
    await this.initialize();
    return this.using(client => this.read(client));
  }

  async save(actor: string, revision: number, override: boolean | null) {
    if (!this.configured()) throw postgresUnavailable();
    await this.initialize();
    return this.using(async client => {
      await client.query('BEGIN');
      try {
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended('mexico-web-sales-discount',0))");
        const current = await this.read(client);
        if (current.revision !== revision) {
          throw new ConflictError('El comportamiento cambió. Vuelve a consultarlo antes de guardar.', 'BEHAVIOR_REVISION_CONFLICT');
        }
        const next = { revision: revision + 1, override };
        await client.query(
          'INSERT INTO tuvansa.sales_discount_behavior_audit(revision,enabled,changed_by) VALUES ($1,$2,$3)',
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

export const salesDiscountBehavior = new PostgresSalesDiscountBehavior();
