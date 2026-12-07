import { historicalReceptionCancellationSchemaSql } from '../../../../purchasing/purchase-receptions/infrastructure/datasources/historical-purchase-reception-cancellation-reads.js';
import { historyNumbers, readHistory, usePostgresHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';

export async function readSupplierPurchasedProducts(supplierId: number, detail: boolean) {
  const postgres = usePostgresHistory();
  const [schema] = postgres ? await readHistory<{ available: boolean }>(historicalReceptionCancellationSchemaSql) : [];
  const cancellationJoin = schema?.available ? `
    LEFT JOIN tuvansa.purchase_reception_cancellations cancellation
      ON cancellation.company_id = FDOC.DMULTICIA
      AND cancellation.legacy_receipt_id = FDOC.DSEQ
      AND cancellation.historical_source->>'number' = FDOC.DNUM
  ` : '';
  const effective = (column: string) => schema?.available
    ? `CASE WHEN cancellation.legacy_receipt_id IS NOT NULL THEN 0 ELSE ${column} END`
    : column;
  const date = postgres ? 'LEFT(DFECHA, 10)' : 'DATE(DFECHA)';

  const projection = detail
    ? 'SELECT id, product_code AS "productCode", description, quantity, price, document, date, pieces'
    : `SELECT MIN(id) AS id, product_code AS "productCode", description,
         SUM(quantity) AS quantity, SUM(quantity * price) AS amount`;
  const order = detail ? 'ORDER BY id' : 'GROUP BY product_code, description ORDER BY product_code';
  const rows = await readHistory<Record<string, unknown>>(`
    ${projection}
    FROM (
      SELECT FAXINV.AISEQ AS id, ICOD AS product_code, IDESCR AS description,
             ${effective('AICANTF')} AS quantity, ${effective('AIPRECIO')} AS price,
             DNUM AS document, ${date} AS date, AIPZAS AS pieces
      FROM FAXINV LEFT JOIN FPRV ON FAXINV.PRVSEQ = FPRV.PRVSEQ
      LEFT JOIN FINV ON FAXINV.ISEQ = FINV.ISEQ
      LEFT JOIN FDOC ON FAXINV.DSEQ = FDOC.DSEQ
      ${cancellationJoin}
      WHERE FPRV.PRVSEQ = ? AND DEST = 0 AND DMULTICIA = 1 AND AIMES = 1
    ) purchases
    ${order}
  `, [supplierId]);

  const numericFields = detail ? ['id', 'quantity', 'price'] : ['id', 'quantity', 'amount'];
  return rows.map(row => historyNumbers(row, numericFields, { preserveNull: true }));
}
