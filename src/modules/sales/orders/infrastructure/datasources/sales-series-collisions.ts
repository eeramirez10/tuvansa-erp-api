import { connectPostgres, postgresConfigured } from '../../../../../shared/infrastructure/database/postgres-pool.js';
import { readHistory, usePostgresHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';

interface WebOrder {
  id: string;
  number: string;
  deleted: boolean;
  remissions: string[];
  invoices: string[];
}

interface NativeOrder {
  number: string;
  id: number;
  company: number;
  date: string;
}

async function readWebOrders(pattern: string): Promise<WebOrder[]> {
  const client = await connectPostgres();
  try {
    await client.query('BEGIN READ ONLY');
    const { rows: [tables] } = await client.query<{ orders: boolean; remissions: boolean; invoices: boolean }>(
      `SELECT to_regclass('tuvansa.orders') IS NOT NULL AS orders,
              to_regclass('tuvansa.sales_remissions') IS NOT NULL AS remissions,
              to_regclass('tuvansa.sales_ticket_conversions') IS NOT NULL AS invoices`,
    );
    if (!tables?.orders) return [];
    const links = tables.remissions
      ? `LEFT JOIN tuvansa.sales_remissions r ON r.order_id = w.id
         ${tables.invoices ? 'LEFT JOIN tuvansa.sales_ticket_conversions f ON f.remission_id = r.id' : ''}`
      : '';
    const numbers = (column: string) =>
      `COALESCE(array_agg(${column} ORDER BY ${column}) FILTER (WHERE ${column} IS NOT NULL), ARRAY[]::text[])`;
    const { rows } = await client.query<WebOrder>(
      `SELECT w.id::text, upper(trim(w.number)) AS number, w.deleted_at IS NOT NULL AS deleted,
              ${tables.remissions ? numbers('r.number') : 'ARRAY[]::text[]'} AS remissions,
              ${tables.remissions && tables.invoices ? numbers('f.number') : 'ARRAY[]::text[]'} AS invoices
         FROM tuvansa.orders w ${links}
        WHERE w.legacy_id IS NULL AND upper(trim(w.number)) ~ $1
        GROUP BY w.id, w.number, w.deleted_at ORDER BY w.number`, [pattern],
    );
    return rows;
  } finally {
    try { await client.query('ROLLBACK'); } finally { client.release(); }
  }
}

// Derived preflight. Match identifiers by folio and preserve linked document numbers for reconciliation.
export async function readSalesSeriesCollisions(code: string) {
  if (!postgresConfigured() || !/^[A-Z0-9]{1,2}$/.test(code)) return [];
  const web = await readWebOrders(`^${code}[0-9]+$`);
  const nativeByNumber = new Map<string, NativeOrder[]>();
  const date = usePostgresHistory() ? 'LEFT(PEFECHA, 10)' : 'DATE(PEFECHA)';
  for (let offset = 0; offset < web.length; offset += 250) {
    const numbers = web.slice(offset, offset + 250).map(order => order.number);
    const rows = await readHistory<NativeOrder>(
      `SELECT upper(trim(PENUM)) AS number, PESEQ AS id, PEMULTICIA AS company, ${date} AS date
         FROM FPENC WHERE PENUM IN (${numbers.map(() => '?').join(',')})
        ORDER BY PENUM, PESEQ`, numbers,
    );
    for (const row of rows) {
      const matches = nativeByNumber.get(row.number) ?? [];
      matches.push({ ...row, id: Number(row.id), company: Number(row.company) });
      nativeByNumber.set(row.number, matches);
    }
  }
  return web.flatMap(order => (nativeByNumber.get(order.number) ?? []).map(native => ({
    folio: order.number, webId: order.id, webBaja: order.deleted,
    omnisId: native.id, omnisMulticia: native.company, omnisFecha: native.date,
    remisiones: order.remissions.join(', '), facturas: order.invoices.join(', '),
  })));
}
