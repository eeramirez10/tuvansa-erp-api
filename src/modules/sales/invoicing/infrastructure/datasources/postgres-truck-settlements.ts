import { ApplicationError } from '../../../../../shared/domain/errors/application-error.js';
import { ConflictError } from '../../../../../shared/domain/errors/conflict-error.js';
import {
  connectPostgres, postgresConfigured, postgresUnavailable,
  type PostgresClient, type PostgresConnectionFactory,
} from '../../../../../shared/infrastructure/database/postgres-pool.js';
import { migratePostgres } from '../../../../../shared/infrastructure/datasources/postgres-schema.js';
import { requireCustomer } from '../../../../../shared/infrastructure/http/customer-scope.js';
import { ensureInventoryAdjustmentSchema } from '../../../../inventories/movements/infrastructure/datasources/postgres-inventory-adjustments.js';
import { ensureSupplierCatalogSchema } from '../../../../accounts-payable/suppliers/infrastructure/datasources/postgres-supplier-catalog-data-source.js';
import type { TruckSettlementReceipt } from '../../domain/truck-settlement-receipt.js';
import { lockInvoiceTransfer } from './invoice-transfer-reads.js';

const migrations = [{ id: 'mexico_truck_settlements', sql: `
  CREATE SEQUENCE tuvansa.truck_settlement_entry_ids START WITH 8000000000000;
  CREATE TABLE tuvansa.truck_settlements (
    invoice_id bigint PRIMARY KEY,
    customer_id bigint NOT NULL,
    actor text NOT NULL,
    request_key uuid UNIQUE NOT NULL,
    fingerprint char(64) NOT NULL,
    result jsonb NOT NULL CHECK ((result->>'invoiceId')::bigint IS NOT DISTINCT FROM invoice_id),
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX truck_settlements_customer ON tuvansa.truck_settlements(customer_id,invoice_id);
` }];

interface TruckSettlementConfirmation {
  invoiceId: number;
  customerId: number;
  actorId: string;
  requestKey: string;
  fingerprint: string;
}

export interface TruckSettlementPosting {
  invoiceId: number;
  customerId: number;
  result: TruckSettlementReceipt;
}

type SettlementFilter = { invoiceIds: readonly number[] } | { customerIds: readonly number[] } | { supplierIds: readonly number[] };

export async function allocateTruckSettlementEntryIds(client: PostgresClient, count: number): Promise<number[]> {
  if (!count) return [];
  const { rows } = await client.query<{ id: string }>(
    "SELECT nextval('tuvansa.truck_settlement_entry_ids') AS id FROM generate_series(1,$1::int)", [count],
  );
  return rows.map(({ id }) => Number(id));
}

export async function truckSettlementsOn(client: PostgresClient, filter: SettlementFilter): Promise<TruckSettlementPosting[]> {
  const ids = 'invoiceIds' in filter ? filter.invoiceIds : 'customerIds' in filter ? filter.customerIds : filter.supplierIds;
  if (!ids.length) return [];
  const { rows: [table] } = await client.query<{ available: boolean }>(
    "SELECT to_regclass('tuvansa.truck_settlements') IS NOT NULL AS available",
  );
  if (!table?.available) return [];
  const condition = 'invoiceIds' in filter ? 'invoice_id=ANY($1::bigint[])'
    : 'customerIds' in filter ? 'customer_id=ANY($1::bigint[])'
      : `EXISTS (SELECT 1 FROM jsonb_to_recordset(result->'commissions') AS c("supplierId" bigint)
           WHERE c."supplierId"=ANY($1::bigint[]))`;
  const { rows } = await client.query<TruckSettlementPosting>(
    `SELECT invoice_id::float8 AS "invoiceId",customer_id::float8 AS "customerId",result
       FROM tuvansa.truck_settlements WHERE ${condition} ORDER BY invoice_id`, [ids],
  );
  return rows;
}

export async function readTruckSettlements(filter: SettlementFilter) {
  if (!postgresConfigured()) return [];
  const client = await connectPostgres();
  try { return await truckSettlementsOn(client, filter); }
  finally { client.release(); }
}

export class PostgresTruckSettlements {
  private migration?: Promise<void>;

  constructor(
    private readonly connect: PostgresConnectionFactory = connectPostgres,
    private readonly configured = postgresConfigured,
  ) {}

  private async withClient<T>(run: (client: PostgresClient) => Promise<T>) {
    let client: PostgresClient | undefined;
    try {
      client = await this.connect();
      return await run(client);
    } catch (error) {
      if (error instanceof ApplicationError) throw error;
      throw new ApplicationError('No fue posible consultar o registrar la liquidación.', 'TRUCK_SETTLEMENT_UNAVAILABLE', 503);
    } finally { client?.release(); }
  }

  async confirm(
    input: TruckSettlementConfirmation,
    writeEffects: (client: PostgresClient) => Promise<TruckSettlementReceipt>,
  ): Promise<TruckSettlementReceipt> {
    if (!this.configured()) throw postgresUnavailable();
    requireCustomer(input.customerId);
    this.migration ??= this.withClient(async (client) => {
      await ensureInventoryAdjustmentSchema(client);
      await ensureSupplierCatalogSchema(client);
      await migratePostgres(client, migrations);
    }).catch((error: unknown) => { delete this.migration; throw error; });
    await this.migration;

    return this.withClient(async (client) => {
      await client.query('BEGIN');
      try {
        const receipt = await this.save(client, input, writeEffects);
        await client.query('COMMIT');
        return receipt;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    });
  }

  private async save(
    client: PostgresClient, input: TruckSettlementConfirmation,
    writeEffects: (client: PostgresClient) => Promise<TruckSettlementReceipt>,
  ) {
    const { invoiceId, customerId, actorId, requestKey, fingerprint } = input;
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('truck-settlement-request:'||$1::text,0))", [requestKey]);
    const { rows: [previous] } = await client.query<TruckSettlementPosting & { fingerprint: string; actor: string }>(
      `SELECT invoice_id::float8 AS "invoiceId",customer_id::float8 AS "customerId",actor,fingerprint,result
         FROM tuvansa.truck_settlements WHERE request_key=$1`, [requestKey],
    );
    if (previous) {
      if (previous.fingerprint === fingerprint && previous.actor === actorId
        && previous.invoiceId === invoiceId && previous.customerId === customerId) return previous.result;
      throw new ConflictError('La clave del envío ya pertenece a otra liquidación.', 'TRUCK_SETTLEMENT_REQUEST_REUSED');
    }
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('sales-credit:1:'||$1::text,0))", [customerId]);
    await lockInvoiceTransfer(client, invoiceId);
    const { rows: [settled] } = await client.query('SELECT 1 FROM tuvansa.truck_settlements WHERE invoice_id=$1', [invoiceId]);
    if (settled) throw new ConflictError('El documento ya ha sido liquidado.', 'TRUCK_SETTLEMENT_ALREADY_SETTLED');

    const receipt = await writeEffects(client);
    await client.query(
      `INSERT INTO tuvansa.truck_settlements(invoice_id,customer_id,actor,request_key,fingerprint,result)
       VALUES($1,$2,$3,$4,$5,$6::jsonb)`, [invoiceId, customerId, actorId, requestKey, fingerprint, JSON.stringify(receipt)],
    );
    return receipt;
  }
}
