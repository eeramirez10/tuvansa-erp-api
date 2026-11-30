import type { PostgresClient } from '../../../../../shared/infrastructure/database/postgres-pool.js';
import { nextDocumentNumber, type DocumentSeries } from '../../domain/document-series.js';

type NumberedTable = 'purchase_orders' | 'purchase_receptions';

export async function reserveWebDocumentNumber(client: PostgresClient, table: NumberedTable, series: DocumentSeries) {
  const prefix = series.nativeFolio ? series.code : `${series.code}W`;
  // The emitted folio is globally unique in its table. Keep the same lock even if the width changes.
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('document-series:' || $1 || ':' || $2,0))", [table, prefix]);
  const { rows: [issued] } = await client.query<{ last: string | null }>(
    `SELECT max(substring(number,$1::int)::bigint)::text AS last FROM tuvansa.${table} WHERE number ~ $2`,
    [prefix.length + 1, `^${prefix}[0-9]+$`],
  );
  return nextDocumentNumber(series, Number(issued?.last ?? 0), prefix);
}
