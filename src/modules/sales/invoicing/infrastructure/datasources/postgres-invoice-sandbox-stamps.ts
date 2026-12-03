import { createHash, randomUUID } from 'node:crypto';
import { ConflictError } from '../../../../../shared/domain/errors/conflict-error.js';
import { connectPostgres, type PostgresClient, type PostgresConnectionFactory } from '../../../../../shared/infrastructure/database/postgres-pool.js';
import { migratePostgres } from '../../../../../shared/infrastructure/datasources/postgres-schema.js';
import type { SandboxInvoiceStampStore, SandboxStampEntry, SandboxStampResult } from '../../domain/datasources/sandbox-invoice-stamp.js';

// Derivada. Each FEW keeps its original request and audit independently of its fiscal status.
const migrations = [{ id: 'sales_facturama_sandbox_stamps', sql: `
  CREATE TABLE tuvansa.sales_facturama_sandbox_stamps (
    invoice_id bigint PRIMARY KEY REFERENCES tuvansa.sales_ticket_conversions(remission_id),
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
    state text NOT NULL CHECK (state IN ('sending','uncertain','rejected','stamped')),
    reason text,
    actor text NOT NULL,
    last_actor text NOT NULL,
    attempt_token uuid NOT NULL,
    attempt_until timestamptz,
    attempts integer NOT NULL DEFAULT 1 CHECK (attempts>0),
    provider_id text UNIQUE,
    uuid uuid UNIQUE,
    certifier_rfc text,
    recovered boolean,
    xml bytea,
    sha256 text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((state='sending') = (attempt_until IS NOT NULL)),
    CHECK (state<>'stamped' OR (xml IS NOT NULL AND uuid IS NOT NULL AND provider_id IS NOT NULL AND sha256 IS NOT NULL))
  );
` }];

const fields = `state, reason,
  (state='uncertain' OR (state='sending' AND attempt_until<=now())) AS "canRetry",
  CASE WHEN payload->>'provider'='factura-digital' THEN 'factura-digital' ELSE 'facturama' END AS provider,
  provider_id AS "providerId", uuid, COALESCE(payload->>'Date',payload->'input'->>'Date') AS "issuedAt"`;

export class PostgresInvoiceSandboxStamps implements SandboxInvoiceStampStore {
  private initialization: Promise<void> | undefined;

  constructor(private readonly connect: PostgresConnectionFactory = connectPostgres) {}

  private async using<T>(run: (client: PostgresClient) => Promise<T>) {
    const client = await this.connect();
    try { return await run(client); } finally { client.release(); }
  }

  async find(invoiceId: number) {
    return this.using(async client => {
      const { rows: [schema] } = await client.query<{ present: boolean }>(
        "SELECT to_regclass('tuvansa.sales_facturama_sandbox_stamps') IS NOT NULL AS present");
      if (!schema?.present) return null;
      const { rows: [entry] } = await client.query<SandboxStampEntry>(
        `SELECT ${fields} FROM tuvansa.sales_facturama_sandbox_stamps WHERE invoice_id=$1`, [invoiceId]);
      return entry ?? null;
    });
  }

  async claim(invoiceId: number, actor: string, payload: object | null) {
    this.initialization ??= this.using(client => migratePostgres(client, migrations)).catch(error => {
      this.initialization = undefined;
      throw error;
    });
    await this.initialization;
    return this.using(async client => {
      const token = randomUUID();
      const statement = payload ? `
        INSERT INTO tuvansa.sales_facturama_sandbox_stamps AS attempt
          (invoice_id,payload,state,actor,last_actor,attempt_token,attempt_until)
        VALUES ($1,$4::jsonb,'sending',$2,$2,$3,now()+
          CASE WHEN $4::jsonb->>'provider'='factura-digital' THEN interval '4 minutes' ELSE interval '2 minutes' END)
        ON CONFLICT (invoice_id) DO NOTHING RETURNING payload` : `
        UPDATE tuvansa.sales_facturama_sandbox_stamps SET
          state='sending',reason=NULL,attempt_token=$3,attempt_until=now()+
            CASE WHEN payload->>'provider'='factura-digital' THEN interval '4 minutes' ELSE interval '2 minutes' END,
          last_actor=$2,attempts=attempts+1,updated_at=now()
        WHERE invoice_id=$1 AND (state='uncertain' OR (state='sending' AND attempt_until<=now()))
        RETURNING payload`;
      const { rows: [entry] } = await client.query<{ payload: unknown }>(
        statement, [invoiceId, actor, token, ...(payload ? [JSON.stringify(payload)] : [])]);
      return entry ? { token, payload: entry.payload } : null;
    });
  }

  async finish(invoiceId: number, token: string, outcome: SandboxStampResult | { state: 'uncertain' | 'rejected'; reason: string }) {
    return this.using(async client => {
      const values = 'state' in outcome
        ? [outcome.state, outcome.reason, null, null, null, null, null, null]
        : ['stamped', null, outcome.id, outcome.uuid, outcome.certifierRfc, outcome.recovered, outcome.xml,
          createHash('sha256').update(outcome.xml).digest('hex')];
      const { rows: [entry] } = await client.query<SandboxStampEntry>(`
        UPDATE tuvansa.sales_facturama_sandbox_stamps SET state=$3,reason=$4,provider_id=$5,uuid=$6,
          certifier_rfc=$7,recovered=$8,xml=$9,sha256=$10,attempt_until=NULL,updated_at=now()
        WHERE invoice_id=$1 AND attempt_token=$2 AND state='sending' RETURNING ${fields}`, [invoiceId, token, ...values]);
      if (!entry) throw new ConflictError('La operación cambió mientras se esperaba el timbre. Consulta el estado.', 'SANDBOX_STAMP_CHANGED');
      return entry;
    });
  }

  async xml(invoiceId: number) {
    if ((await this.find(invoiceId))?.state !== 'stamped') return null;
    return this.using(async client => {
      const { rows: [entry] } = await client.query<{ xml: Uint8Array }>(
        "SELECT xml FROM tuvansa.sales_facturama_sandbox_stamps WHERE invoice_id=$1 AND state='stamped'", [invoiceId]);
      return entry ? Buffer.from(entry.xml) : null;
    });
  }
}
