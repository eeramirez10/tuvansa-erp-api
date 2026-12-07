import { historyNumbers, readHistory, usePostgresHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';

const day = (column: string) => usePostgresHistory() ? `LEFT(${column}, 10)` : `DATE(${column})`;

export async function readSupplierOrderProducts(supplierId: number, quoted: boolean) {
  const orderFields = quoted
    ? `PLCANT AS "quotedQuantity", PENUM AS "quoteNumber", ${day('PEFECHA')} AS date`
    : `PLCANT AS "orderedQuantity", PENUM AS "orderNumber", ${day('PEFECHA')} AS "orderDate",
       ${day('PEDATE2')} AS "expectedAt", PEDESDE AS source, PESPEDIDO AS status, PLCLASE AS class,
       PLUNIDAD AS "priceUnit", PLFACTOR AS factor, PLASIGNPZAS AS "assignedPieces",
       PLASIGNADO AS assigned, PEPAR2 AS notes, PEALMACEN AS warehouse`;
  const rows = await readHistory<Record<string, unknown>>(`
    SELECT FPLIN.PLSEQ AS id, ICOD AS "productCode", IDESCR AS description,
           PLSURT AS "fulfilledQuantity", PLCANT - PLSURT AS "remainingQuantity", ISTKACT AS stock,
           PLPRECI AS price, IUM AS unit, ${orderFields}
    FROM FPLIN LEFT JOIN FPRV ON FPLIN.PRVSEQ = FPRV.PRVSEQ
    LEFT JOIN FINV ON FPLIN.ISEQ = FINV.ISEQ
    LEFT JOIN FPENC ON FPLIN.PESEQ = FPENC.PESEQ
    WHERE FPRV.PRVSEQ = ? AND PESPEDIDO ${quoted ? '=' : '<>'} 5 AND PEMULTICIA = 1
    ORDER BY FPRV.PRVSEQ, FPLIN.PLSEQ
  `, [supplierId]);
  const numericFields = ['id', 'fulfilledQuantity', 'remainingQuantity', 'stock', 'price'];
  return rows.map(row => historyNumbers(row, [
    ...numericFields,
    ...(quoted ? ['quotedQuantity'] : ['orderedQuantity', 'status', 'factor', 'assigned']),
  ], { preserveNull: true }));
}

export async function readSupplierFillRate(supplierId: number) {
  const rows = await readHistory<Record<string, unknown>>(`
    SELECT FPENC.PESEQ AS id, PENUM AS "orderNumber", ${day('PEFECHA')} AS date,
           ${day('PEVENCE')} AS "dueDate", PEDESDE AS source, PESURT AS fulfilled,
           PENUMELLOS AS "supplierOrder", PECANT AS amount, PEBRUTO AS gross,
           PEDESC AS discount, PESPEDIDO AS status
    FROM FPENC LEFT JOIN FPRV ON FPENC.PRVSEQ = FPRV.PRVSEQ
    WHERE FPRV.PRVSEQ = ? AND PEMULTICIA = 1
    ORDER BY FPRV.PRVSEQ, FPENC.PESEQ
  `, [supplierId]);
  return rows.map(row => historyNumbers(row, ['id', 'fulfilled', 'amount', 'gross', 'discount', 'status'], { preserveNull: true }));
}
