import type { PostgresClient } from '../../../../../shared/infrastructure/database/postgres-pool.js';
import { nextDocumentNumber, type DocumentSeries } from '../../domain/document-series.js';

type NumberedScope = 'purchase_orders' | 'purchase_receptions' | 'sales_documents';

export async function reserveWebDocumentNumber(client: PostgresClient, scope: NumberedScope, series: DocumentSeries) {
  const prefix = series.nativeFolio ? series.code : `${series.code}W`;
  // Keep the same lock even if the width changes or billing reuses a series for a different document type.
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('document-series:' || $1 || ':' || $2,0))", [scope, prefix]);
  let source = `tuvansa.${scope}`;
  if (scope === 'sales_documents') {
    const { rows: [conversions] } = await client.query<{ available: boolean }>(
      "SELECT to_regclass('tuvansa.sales_ticket_conversions') IS NOT NULL AS available",
    );
    source = conversions?.available
      ? '(SELECT number FROM tuvansa.sales_remissions UNION ALL SELECT number FROM tuvansa.sales_ticket_conversions) AS documents'
      : 'tuvansa.sales_remissions';
  }
  const { rows: [issued] } = await client.query<{ last: string | null }>(
    `SELECT max(substring(number,$1::int)::bigint)::text AS last FROM ${source} WHERE number ~ $2`,
    [prefix.length + 1, `^${prefix}[0-9]+$`],
  );
  return nextDocumentNumber(series, Number(issued?.last ?? 0), prefix);
}
