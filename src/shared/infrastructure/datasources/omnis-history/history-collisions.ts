import type { PostgresClient } from '../../database/postgres-pool.js';
import { incomingHistorySchema } from './history-tables.js';

// Each identity is checked in its native namespace. Converted invoices share a
// local remittance ID, and native order edits retain the legacy ID deliberately.
const documents = [
  { web: 'orders', native: 'fpenc', folio: 'penum', id: 'peseq', filter: 'w.legacy_id IS NULL' },
  { web: 'purchase_orders', native: 'fpenc', folio: 'penum', id: 'peseq' },
  { web: 'purchase_receptions', native: 'fdoc', folio: 'dnum', id: 'dseq' },
  { web: 'sales_remissions', native: 'fdoc', folio: 'dnum', id: 'dseq' },
  { web: 'sales_ticket_conversions', native: 'fdoc', folio: 'dnum' },
  { web: 'inventory_adjustments', native: 'fdoc', folio: 'dnum', id: 'dseq', webFolio: 'document_no' },
  { web: 'purchase_expense_documents', native: 'fdoc', folio: 'dnum', id: 'dseq' },
  { web: 'purchase_reception_cancellations', native: 'fdoc', folio: 'dnum', id: 'dseq' },
  { web: 'sales_remission_cancellations', native: 'fdoc', folio: 'dnum', id: 'dseq' },
  { web: 'client_catalog', native: 'fcli', folio: 'clicod', id: 'cliseq', webFolio: 'code', filter: 'NOT w.legacy' },
  { web: 'supplier_catalog', native: 'fprv', folio: 'prvcod', id: 'prvseq', webFolio: 'code', filter: 'NOT w.legacy' },
  { web: 'bank_catalog_accounts', native: 'fbenc', folio: 'bcod', id: 'bseq', webFolio: 'code', filter: 'NOT w.legacy' },
  { web: 'manual_accounting_policies', native: 'fpoliza', folio: 'ponum', id: 'poseq' },
  ...['bank_transfers', 'customer_collections', 'supplier_payments', 'purchase_expense_batches', 'purchase_reception_cancellations'].map(web =>
    ({ web, native: 'fpoliza', folio: 'ponum', webFolio: 'policy_number' })),
] as const;

const bankPostings = [
  { web: 'bank_transfer_movements', id: 'baseq' },
] as const;

export async function assertHistoryCollisions(client: PostgresClient) {
  const { rows } = await client.query<{ name: string }>(
    "SELECT name FROM unnest($1::text[]) name WHERE to_regclass('tuvansa.'||name) IS NOT NULL",
    [[...documents, ...bankPostings].map(({ web }) => web)],
  );
  const present = new Set(rows.map(row => row.name));
  const conflicts: string[] = [];
  for (const entry of documents) {
    if (!present.has(entry.web)) continue;
    const webFolio = 'webFolio' in entry ? entry.webFolio : 'number';
    const criteria = ['upper(trim(n.' + entry.folio + ')) = upper(trim(w.' + webFolio + '))'];
    if ('id' in entry) criteria.push('n.' + entry.id + ' = w.id');
    const filter = 'filter' in entry ? ' WHERE ' + entry.filter : '';
    const { rows: matches } = await client.query(
      'SELECT 1 FROM tuvansa.' + entry.web + ' w JOIN ' + incomingHistorySchema + '.' + entry.native +
      ' n ON (' + criteria.join(' OR ') + ')' + filter + ' LIMIT 1',
    );
    if (matches.length) conflicts.push(entry.web);
  }
  for (const { web, id } of bankPostings) {
    if (!present.has(web)) continue;
    const { rows: matches } = await client.query(
      'SELECT 1 FROM tuvansa.' + web + ' w JOIN ' + incomingHistorySchema + '.fbanmov n ON n.' + id + ' = w.id LIMIT 1',
    );
    if (matches.length) conflicts.push(web);
  }
  if (conflicts.length) throw new Error('Colisión con operaciones web en: ' + conflicts.join(', '));
}
