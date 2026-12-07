import { historicalReceptionCancellationSchemaSql } from '../../../../purchasing/purchase-receptions/infrastructure/datasources/historical-purchase-reception-cancellation-reads.js';
import { historyNumbers, readHistory, usePostgresHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';

const purchasePanels = {
  'purchased-products': {
    projection: `MIN(id) AS id, product_code AS "productCode", description,
                 SUM(quantity) AS quantity, SUM(quantity * price) AS amount`,
    clause: 'GROUP BY product_code, description ORDER BY product_code',
    numericFields: ['id', 'quantity', 'amount'],
  },
  'purchased-products-detail': {
    projection: 'id, product_code AS "productCode", description, quantity, price, document, date, pieces',
    clause: 'ORDER BY id',
    numericFields: ['id', 'quantity', 'price'],
  },
  'price-history': {
    projection: 'id, product_code AS "productCode", description, quantity, price, date',
    clause: 'WHERE quantity > 1 ORDER BY id',
    numericFields: ['id', 'quantity', 'price'],
  },
  'grouped-price-history': {
    projection: `MIN(id) AS id, product_code AS "productCode", MAX(description) AS description,
                 SUM(quantity) AS quantity, price, MIN(date) AS "fromDate", MAX(date) AS "toDate"`,
    clause: 'WHERE quantity > 1 GROUP BY product_code, price ORDER BY product_code, price',
    numericFields: ['id', 'quantity', 'price'],
  },
};

async function purchaseCancellationProjection() {
  const [schema] = usePostgresHistory()
    ? await readHistory<{ available: boolean }>(historicalReceptionCancellationSchemaSql)
    : [];
  const cancellationJoin = schema?.available ? `
    LEFT JOIN tuvansa.purchase_reception_cancellations cancellation
      ON cancellation.company_id = FDOC.DMULTICIA
      AND cancellation.legacy_receipt_id = FDOC.DSEQ
      AND cancellation.historical_source->>'number' = FDOC.DNUM
  ` : '';
  const effective = (column: string) => schema?.available
    ? `CASE WHEN cancellation.legacy_receipt_id IS NOT NULL THEN 0 ELSE ${column} END`
    : column;
  return { cancellationJoin, effective };
}

export async function readSupplierPurchasedProducts(supplierId: number, key: keyof typeof purchasePanels) {
  const { cancellationJoin, effective } = await purchaseCancellationProjection();
  const date = usePostgresHistory() ? 'LEFT(DFECHA, 10)' : 'DATE(DFECHA)';
  const panel = purchasePanels[key];
  const rows = await readHistory<Record<string, unknown>>(`
    SELECT ${panel.projection}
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
    ${panel.clause}
  `, [supplierId]);

  return rows.map(row => historyNumbers(row, panel.numericFields, { preserveNull: true }));
}

const months = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

export async function readSupplierAnnualPurchases(supplierId: number, summary: boolean) {
  const { cancellationJoin, effective } = await purchaseCancellationProjection();
  const postgres = usePostgresHistory();
  const year = postgres ? "CAST(NULLIF(LEFT(DFECHA, 4), '') AS INTEGER)" : 'YEAR(DFECHA)';
  const month = postgres ? "CAST(NULLIF(SUBSTRING(DFECHA, 6, 2), '') AS INTEGER)" : 'MONTH(DFECHA)';
  const source = summary ? `
    SELECT FDOC.DSEQ AS id, ${year} AS year, ${month} AS purchase_month,
           ${effective('DBRUTO - DDESC')} AS purchase_value
    FROM FDOC LEFT JOIN FPRV ON FDOC.PRVSEQ = FPRV.PRVSEQ
    ${cancellationJoin}
    WHERE FPRV.PRVSEQ = ? AND DESFACT = 2 AND DEST = 0
  ` : `
    SELECT FAXINV.AISEQ AS id, ICOD AS product_code, IDESCR AS description,
           ${year} AS year, ${month} AS purchase_month, ${effective('AICANTF')} AS purchase_value
    FROM FAXINV LEFT JOIN FPRV ON FAXINV.PRVSEQ = FPRV.PRVSEQ
    LEFT JOIN FDOC ON FAXINV.DSEQ = FDOC.DSEQ
    LEFT JOIN FINV ON FAXINV.ISEQ = FINV.ISEQ
    ${cancellationJoin}
    WHERE FPRV.PRVSEQ = ? AND AIMES = 1 AND DEST = 0
  `;
  const product = summary ? '' : 'product_code, ';
  const columns = summary ? '' : 'product_code AS "productCode", MAX(description) AS description, ';
  const monthlyTotals = months.map((name, index) =>
    `SUM(CASE WHEN purchase_month = ${index + 1} THEN purchase_value ELSE 0 END) AS ${name}`,
  ).join(', ');
  const rows = await readHistory<Record<string, unknown>>(`
    SELECT MIN(id) AS id, ${columns}year, ${monthlyTotals}, SUM(purchase_value) AS total
    FROM (${source}) purchases
    GROUP BY ${product}year ORDER BY ${product}year
  `, [supplierId]);
  return rows.map(row => historyNumbers(row, ['id', 'year', ...months, 'total'], { preserveNull: true }));
}
