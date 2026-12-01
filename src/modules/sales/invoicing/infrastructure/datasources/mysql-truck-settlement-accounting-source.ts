import type { RowDataPacket } from 'mysql2/promise';
import { legacyMysqlPool } from '../../../../../shared/infrastructure/database/legacy-mysql-pool.js';
import type { TruckSettlementAccountingSource } from '../../domain/truck-settlement-accounting.js';
import type { TruckPostingSource } from '../../domain/truck-settlement-posting.js';

type SourceRow = RowDataPacket & Omit<TruckSettlementAccountingSource,
  'childType' | 'products' | 'suppliers' | 'warehouseStock' | 'hasPayableDocuments' | 'customerExists'>
  & { warehouseStock: number; customerExists: number; layers: number; driver: number; helper: number; secondHelper: number };
type ProductRow = RowDataPacket & {
  id: number; code: string; description: string; unit: string; cost: number; taxCategory: number;
  service: number; noLayers: number;
};

// Prefer the exact FPRV key and preserve the identity if the catalog has a case variant.
const supplierIdByCode = `SELECT COALESCE(MIN(CASE WHEN PRVCOD=? THEN PRVSEQ END),MIN(PRVSEQ),0)
  FROM FPRV WHERE UPPER(TRIM(PRVCOD))=UPPER(?) AND TRIM(PRVCOD)<>''`;

export async function readTruckSettlementCustomer(invoiceId: number): Promise<number | null> {
  const [[row]] = await legacyMysqlPool.execute<Array<RowDataPacket & { customerId: number }>>(
    'SELECT CLISEQ AS customerId FROM FDOC WHERE DSEQ=? AND DMULTICIA=1 LIMIT 1', [invoiceId],
  );
  return row?.customerId ?? null;
}

export async function readTruckSettlementAccountingSource(
  invoiceId: number, posting: TruckPostingSource, codes: string[],
): Promise<TruckSettlementAccountingSource | null> {
  const { driver, helper, secondHelper } = posting.payees;
  const [rows] = await legacyMysqlPool.execute<SourceRow[]>(
    `SELECT d.DSEQ AS invoiceId,d.CLISEQ AS customerId,TRIM(c.CLICOD) AS customerCode,
            c.CLINOM AS customerName,d.DNUM AS number,d.DFECHA AS issuedAt,
            NULLIF(d.DVENCE,'1900-12-31') AS dueAt,d.DREFER AS orderNumber,d.DMONEDA AS currency,
            d.DTIPOC AS exchangeRate,c.CLISEQ IS NOT NULL AS customerExists,
            SUBSTRING(f.CIACOMPORTA,37,1)='1' AS warehouseStock,
            (SUBSTRING(f.CIACOMPORTA,67,1)<>'1' AND
              (SUBSTRING(f.CIACOMPORTA,46,1)='1' OR SUBSTRING(f.CIACOMPORTA,24,1)='1'
              OR SUBSTRING(f.CIACOMPORTA,51,1)='1')) AS layers,
            (${supplierIdByCode}) AS driver,(${supplierIdByCode}) AS helper,(${supplierIdByCode}) AS secondHelper
       FROM FDOC d LEFT JOIN FCLI c ON c.CLISEQ=d.CLISEQ JOIN FCIA f ON f.CIASEQ=d.DMULTICIA
      WHERE d.DSEQ=? AND d.DMULTICIA=1 AND d.DNUM=? AND d.DEST=0 AND d.DESFACT=1 AND d.DINICIAL<>1 LIMIT 1`,
    [driver.code, driver.code, helper.code, helper.code, secondHelper.code, secondHelper.code, invoiceId, posting.number],
  );
  const origin = rows[0];
  if (!origin) return null;
  const supplierIds = { driver: origin.driver, helper: origin.helper, secondHelper: origin.secondHelper };
  const [productRows, [[childType]], [[duplicate]]] = await Promise.all([
    codes.length ? legacyMysqlPool.execute<ProductRow[]>(
      `SELECT ISEQ AS id,TRIM(ICOD) AS code,TRIM(IDESCR) AS description,TRIM(IUM) AS unit,
              ILISTA5 AS cost,IPORCIVA AS taxCategory,ITIPO=4 AS service,INOCAPAS AS noLayers
         FROM FINV WHERE ICOD IN (${codes.map(() => '?').join(',')}) ORDER BY ISEQ`, codes,
    ).then(([found]) => found) : Promise.resolve([]),
    legacyMysqlPool.execute<Array<RowDataPacket & { code: string; vat: number }>>(
      'SELECT TICLA AS code, TIIVA0 AS vat FROM FTIPMV WHERE TICLA=? ORDER BY TISEQ LIMIT 1', [origin.number.charAt(0)],
    ),
    legacyMysqlPool.execute<Array<RowDataPacket & { present: number }>>(
      `SELECT EXISTS(SELECT 1 FROM FDOC WHERE DMULTICIA=1 AND DNUM=? AND PRVSEQ>0
        AND PRVSEQ IN (?,?,?)) AS present`, [origin.number, origin.driver, origin.helper, origin.secondHelper],
    ),
  ]);
  const byCode = new Map<string, ProductRow>();
  for (const product of productRows) {
    if (!byCode.has(product.code.toUpperCase())) byCode.set(product.code.toUpperCase(), product);
  }
  const products = codes.flatMap((code) => {
    const product = byCode.get(code.toUpperCase());
    return product ? [{
      id: product.id, code, description: product.description, unit: product.unit, cost: product.cost,
      taxCategory: product.taxCategory, service: product.service === 1, usesLayers: origin.layers === 1 && product.noLayers !== 1,
    }] : [];
  });
  return {
    invoiceId: origin.invoiceId, customerId: origin.customerId, customerCode: origin.customerCode ?? '',
    customerName: origin.customerName ?? '', number: origin.number, issuedAt: origin.issuedAt, dueAt: origin.dueAt,
    orderNumber: origin.orderNumber, currency: origin.currency, exchangeRate: origin.exchangeRate,
    warehouseStock: origin.warehouseStock === 1, customerExists: origin.customerExists === 1,
    childType: childType ? { code: childType.code, vat: childType.vat } : null, products,
    suppliers: supplierIds, hasPayableDocuments: duplicate?.present === 1,
  };
}
