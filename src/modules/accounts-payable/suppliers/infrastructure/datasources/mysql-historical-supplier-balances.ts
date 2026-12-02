import { historyNumbers, readHistory, usePostgresHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';

export interface HistoricalSupplierBalance {
  id: number;
  company: number;
  document: string;
  date: string;
  originalAmount: number;
  amount: number;
  currency: number;
  exchangeRate: number;
  groupingStatus: string;
  activeSupplier: number;
}

const dateOnly = (column: string) => usePostgresHistory() ? `LEFT(${column}, 10)` : `DATE(${column})`;

// ADAPTADA: misma cuenta, compañía y estatus de EPRV#2/240.
export async function readHistoricalSupplierBalances(supplierId: number, ids?: number[]) {
  if (ids?.length === 0) return [];
  const days = usePostgresHistory()
    ? "CURRENT_DATE - CAST(NULLIF(NULLIF(LEFT(DVENCE, 10), ''), '0000-00-00') AS date)"
    : 'DATEDIFF(CURRENT_DATE, DVENCE)';
  const rows = await readHistory<HistoricalSupplierBalance>(`
    SELECT FDOC.DSEQ AS id, DMULTICIA AS company, DNUM AS document,
           ${dateOnly('DFECHA')} AS date, ${dateOnly('DVENCE')} AS "dueDate",
           ${days} AS days, DCANTF AS "originalAmount",
           DCANT AS amount, DMONEDA AS currency, DREFER AS reference,
           ${dateOnly('DFECHAPROGR')} AS "scheduledAt", DPAR2 AS "secondaryReference",
           DRUTA AS route, DTIPOC AS "exchangeRate", DFOLIO AS folio,
           DSTATUS AS "groupingStatus", (PRVBAJA = '1900-12-31') AS "activeSupplier"
    FROM FDOC JOIN FPRV ON FDOC.PRVSEQ = FPRV.PRVSEQ
    WHERE FPRV.PRVSEQ = ? AND DEST = 0 AND DMULTICIA = 1 AND DESCXC = 2
      ${ids ? `AND FDOC.DSEQ IN (${ids.map(() => '?').join(',')})` : ''}
    ORDER BY FDOC.DSEQ
  `, [supplierId, ...(ids ?? [])]);
  return rows.map(row => historyNumbers(row, ['id', 'company', 'originalAmount', 'amount', 'currency', 'exchangeRate', 'activeSupplier']));
}
