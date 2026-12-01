import { historyNumbers, readHistory, usePostgresHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import type { RowDataPacket } from 'mysql2';
import type { ClientBalanceDataSource } from '../../domain/datasources/client-balance-data-source.js';
import { ClientBalanceDocument } from '../../domain/entities/client-balance-document.js';
import type {
  ClientBalanceResult,
  ClientBalanceSearchCriteria,
} from '../../domain/repositories/client-balance-repository.js';

interface ClientRow extends RowDataPacket {
  id: number;
  code: string;
  name: string;
  currentBalance: number;
}

interface BalanceSummaryRow extends RowDataPacket {
  totalBalance: number;
  overdueBalance: number;
  notDueBalance: number;
  documentCount: number;
  overdueDocumentCount: number;
  notDueDocumentCount: number;
}

interface CountRow extends RowDataPacket {
  total: number;
}

interface BalanceDocumentRow extends RowDataPacket {
  id: number;
  documentNumber: string;
  documentDate: string;
  dueDate: string;
  daysOverdue: number;
  balance: number;
  amount: number;
  currencyId: number;
  currencyName: string;
  exchangeRate: number;
  reference: string;
  scheduledDate: string | null;
  branchId: number;
  deliveryReceipt: string;
  deliveryReceiptDate: string | null;
  customerOrder: string;
  internalReference: string;
  documentStatus: string;
  canceled: number;
  appliesToClientCode: string;
}

const money = (value: number): number => Math.round(value * 100) / 100;

const mexicoToday = "(CURRENT_TIMESTAMP AT TIME ZONE 'America/Mexico_City')::date";

const dueStatusCondition = (status: ClientBalanceSearchCriteria['dueStatus'], today: string): string => {
  if (status === 'overdue') return ' AND d.DVENCE < ' + today;
  if (status === 'notDue') return ' AND d.DVENCE >= ' + today;
  return '';
};

const toBalanceDocument = (row: BalanceDocumentRow): ClientBalanceDocument =>
  ClientBalanceDocument.create({
  id: row.id,
  number: row.documentNumber,
  date: row.documentDate,
  dueDate: row.dueDate,
  daysOverdue: row.daysOverdue,
  sign: row.balance < 0 ? 'credit' : 'charge',
  amountInBaseCurrency: money(Math.abs(row.balance)),
  amount: money(Math.abs(row.amount)),
  currency: {
    id: row.currencyId,
    name: row.currencyName,
  },
  exchangeRate: row.exchangeRate,
  reference: row.reference,
  scheduledDate: row.scheduledDate,
  appliesToClientCode: row.appliesToClientCode,
  branchId: row.branchId === 0 ? null : row.branchId,
  deliveryReceipt: row.deliveryReceipt,
  deliveryReceiptDate: row.deliveryReceiptDate,
  customerOrder: row.customerOrder,
  internalReference: row.internalReference,
  status: row.documentStatus,
  isCanceled: row.canceled === 1,
});

export class LegacyMysqlClientBalanceDataSource implements ClientBalanceDataSource {
  async searchByClient(
    criteria: ClientBalanceSearchCriteria,
    canceledDocumentIds: readonly number[] = [],
    documentAdjustments: ReadonlyMap<number, number> = new Map(),
  ): Promise<ClientBalanceResult | null> {
    const postgres = usePostgresHistory();
    const today = postgres ? `TO_CHAR(${mexicoToday}, 'YYYY-MM-DD')` : 'CURDATE()';
    const daysOverdue = postgres
      ? `CASE WHEN pg_input_is_valid(d.DVENCE,'date') THEN GREATEST(${mexicoToday} - CAST(d.DVENCE AS date),0) ELSE 0 END`
      : 'GREATEST(DATEDIFF(CURDATE(), d.DVENCE), 0)';
    const scheduledDate = "NULLIF(d.DFECHAPROGR, '1900-12-31')";
    const receiptDate = postgres ? "NULLIF(LEFT(d.DFECHATALON,10), '1900-12-31')"
      : "CAST(NULLIF(DATE(d.DFECHATALON), '1900-12-31') AS DATE)";
    const clientRows = await readHistory<ClientRow>(`
      SELECT
        CLISEQ AS id,
        TRIM(CLICOD) AS code,
        CLINOM AS name,
        CLISACT AS "currentBalance"
      FROM fcli
      WHERE CLISEQ = ?
      LIMIT 1
    `, [criteria.clientId]);

    const client = clientRows[0];
    if (client === undefined) return null;

    // Derivada. Cada ajuste local se aplica al saldo del folio MySQL, antes de los totales y la paginación.
    // MySQL 5.1 no conserva el alias de un parámetro sin conversión en una tabla derivada.
    const join = !documentAdjustments.size ? '' : `LEFT JOIN (
      ${Array.from(documentAdjustments, () => postgres
        ? 'SELECT CAST(? AS bigint) AS id, CAST(? AS numeric(20,2)) AS amount'
        : 'SELECT CAST(? AS UNSIGNED) AS id, CAST(? AS DECIMAL(20,2)) AS amount').join(' UNION ALL ')}
    ) AS adjustments ON adjustments.id = d.DSEQ`;
    const balance = documentAdjustments.size ? '(d.DCANT + COALESCE(adjustments.amount, 0))' : 'd.DCANT';
    const adjustmentParameters = Array.from(documentAdjustments).flat();
    const outstanding = documentAdjustments.size ? ` AND (adjustments.id IS NULL OR ${balance} <> 0)` : '';
    const activeDocuments = `d.CLISEQ = ?
      AND d.DEST = 0
      AND d.DMULTICIA = 1
      AND d.DESCXC = 1${canceledDocumentIds.length ? ` AND d.DSEQ NOT IN (${canceledDocumentIds.map(() => '?').join(', ')})` : ''}${outstanding}`;
    const activeParameters = [...adjustmentParameters, criteria.clientId, ...canceledDocumentIds];

    const summaryRows = await readHistory<BalanceSummaryRow>(`
      SELECT
        COALESCE(SUM(${balance}), 0) AS "totalBalance",
        COALESCE(SUM(CASE WHEN DVENCE < ${today} THEN ${balance} ELSE 0 END), 0) AS "overdueBalance",
        COALESCE(SUM(CASE WHEN DVENCE >= ${today} THEN ${balance} ELSE 0 END), 0) AS "notDueBalance",
        COUNT(*) AS "documentCount",
        COALESCE(SUM(CASE WHEN DVENCE < ${today} THEN 1 ELSE 0 END), 0) AS "overdueDocumentCount",
        COALESCE(SUM(CASE WHEN DVENCE >= ${today} THEN 1 ELSE 0 END), 0) AS "notDueDocumentCount"
      FROM fdoc d ${join}
      WHERE ${activeDocuments}
    `, activeParameters);

    const searchCondition = criteria.query === undefined
      ? ''
      : ' AND (d.DNUM LIKE ? OR d.DREFER LIKE ? OR d.DREFERELLOS LIKE ? OR d.DTALON LIKE ?)';
    const where = `${activeDocuments}${dueStatusCondition(criteria.dueStatus, today)}${searchCondition}`;
    const searchParameters = criteria.query === undefined
      ? []
      : Array(4).fill(`%${criteria.query}%`);
    const parameters: Array<number | string> = [...activeParameters, ...searchParameters];

    const rows = await readHistory<BalanceDocumentRow>(`
      SELECT
        d.DSEQ AS id,
        TRIM(d.DNUM) AS "documentNumber",
        d.DFECHA AS "documentDate",
        d.DVENCE AS "dueDate",
        ${daysOverdue} AS "daysOverdue",
        ${balance} AS balance,
        d.DCANTF AS amount,
        d.DMONEDA AS "currencyId",
        CASE
          WHEN d.DMONEDA = 0 THEN ''
          WHEN d.DMONEDA = 1 THEN 'PESOS'
          WHEN d.DMONEDA = 2 THEN 'DOLARES'
          ELSE CONCAT('MONEDA ', d.DMONEDA)
        END AS "currencyName",
        d.DTIPOC AS "exchangeRate",
        d.DREFER AS reference,
        ${postgres ? scheduledDate : `CAST(${scheduledDate} AS DATE)`} AS "scheduledDate",
        d.DSUCURSAL AS "branchId",
        d.DTALON AS "deliveryReceipt",
        ${receiptDate} AS "deliveryReceiptDate",
        d.DREFERELLOS AS "customerOrder",
        d.DOTROSTXT AS "internalReference",
        d.DSTATUS AS "documentStatus",
        d.DEST AS canceled,
        d.DPAR0 AS "appliesToClientCode"
      FROM fdoc d ${join}
      WHERE ${where}
      ORDER BY d.DSEQ
      LIMIT ? OFFSET ?
    `, [...parameters, criteria.limit, criteria.offset]);

    const countRows = await readHistory<CountRow>(`
      SELECT COUNT(*) AS total
      FROM fdoc d ${join}
      WHERE ${where}
    `, parameters);

    const summary = summaryRows[0] ?? {
      totalBalance: 0,
      overdueBalance: 0,
      notDueBalance: 0,
      documentCount: 0,
      overdueDocumentCount: 0,
      notDueDocumentCount: 0,
    };

    return {
      client: {
        id: Number(client.id),
        code: client.code,
        name: client.name,
        currentBalance: money(client.currentBalance),
      },
      summary: {
        totalBalance: money(summary.totalBalance),
        overdueBalance: money(summary.overdueBalance),
        notDueBalance: money(summary.notDueBalance),
        documentCount: Number(summary.documentCount),
        overdueDocumentCount: Number(summary.overdueDocumentCount),
        notDueDocumentCount: Number(summary.notDueDocumentCount),
      },
      items: rows.map(row => toBalanceDocument(historyNumbers(row, [
        'id', 'daysOverdue', 'balance', 'amount', 'currencyId', 'exchangeRate', 'branchId', 'canceled',
      ]))),
      total: Number(countRows[0]?.total ?? 0),
    };
  }
}
