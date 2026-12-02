import type { RowDataPacket } from 'mysql2';
import { historyNumbers, readHistory, usePostgresHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import type { SuppliersDataSource } from '../../domain/datasources/suppliers-data-source.js';
import { Supplier } from '../../domain/entities/supplier.js';
import type {
  SupplierNavigationDirection,
  SupplierSearchCriteria,
  SupplierSearchResult,
} from '../../domain/repositories/suppliers-repository.js';

interface SupplierRow extends RowDataPacket {
  id: number;
  code: string;
  name: string;
  street: string;
  neighborhood: string;
  city: string;
  state: string;
  postalCode: string;
  contactName: string;
  phone: string;
  phone2: string;
  fax: string;
  email: string;
  taxId: string;
  curp: string;
  accountingAccount: string;
  priceList: number;
  discount1: number;
  discount2: number;
  paymentTermDays: number;
  applyToSupplierCode: string;
  creditLimit: number;
  currencyId: number;
  type: number;
  actualPaymentTermDays: number;
  previousBalance: number;
  currentBalance: number;
  accumulatedPurchases: number;
  lastPurchaseAt: string | null;
  lastPaymentAt: string | null;
  deactivatedAt: string | null;
  eventsMarker: string;
  notes: string;
  createdAt: string | null;
}

interface CountRow { total: number }
interface IdCodeRow { id: number; code: string }

const dateResult = (column: string) => usePostgresHistory()
  ? `NULLIF(${column}, '1900-12-31')`
  : `CAST(NULLIF(${column}, '1900-12-31') AS DATE)`;
const like = usePostgresHistory() ? 'ILIKE' : 'LIKE';

const selectSupplierFields = `
  FPRV.PRVSEQ AS id,
  PRVCOD AS code,
  PRVNOM AS name,
  PRVDIR AS street,
  PRVCOLONIA AS neighborhood,
  PRVCD AS city,
  PRVEDO AS state,
  PRVCP AS "postalCode",
  PRVCONT AS "contactName",
  PRVTEL AS phone,
  PRVTEL2 AS phone2,
  PRVFAX AS fax,
  PRVEMAIL AS email,
  PRVRFC AS "taxId",
  PRVCURP AS curp,
  PRVCTA AS "accountingAccount",
  PRVLISTA AS "priceList",
  PRVDESC1 AS discount1,
  PRVDESC2 AS discount2,
  PRVPLAZO AS "paymentTermDays",
  PRVAPLICAR AS "applyToSupplierCode",
  PRVCREDIT AS "creditLimit",
  PRVMONEDA AS "currencyId",
  PRVTIPO AS type,
  PRVPLAZOR AS "actualPaymentTermDays",
  PRVSANT AS "previousBalance",
  PRVSACT AS "currentBalance",
  PRVACUMULADO AS "accumulatedPurchases",
  ${dateResult('PRVULTCOM')} AS "lastPurchaseAt",
  ${dateResult('PRVULTPAG')} AS "lastPaymentAt",
  ${dateResult('PRVBAJA')} AS "deactivatedAt",
  PRVEVENTOS AS "eventsMarker",
  PRVOBS AS notes,
  ${dateResult('PRVALTA')} AS "createdAt"
`;

function toSupplier(source: SupplierRow): Supplier {
  const row = historyNumbers(source, [
    'id', 'priceList', 'discount1', 'discount2', 'paymentTermDays', 'creditLimit', 'currencyId', 'type',
    'actualPaymentTermDays', 'previousBalance', 'currentBalance', 'accumulatedPurchases',
  ]);
  return Supplier.create({
    id: row.id,
    code: row.code,
    name: row.name,
    isActive: row.deactivatedAt === null,
    deactivatedAt: row.deactivatedAt,
    address: {
      street: row.street,
      neighborhood: row.neighborhood,
      city: row.city,
      state: row.state,
      postalCode: row.postalCode,
    },
    contact: {
      name: row.contactName,
      phone: row.phone,
      phone2: row.phone2,
      fax: row.fax,
      email: row.email,
    },
    fiscal: {
      taxId: row.taxId,
      curp: row.curp,
      accountingAccount: row.accountingAccount,
    },
    terms: {
      priceList: row.priceList,
      discounts: [row.discount1, row.discount2],
      paymentTermDays: row.paymentTermDays,
      applyToSupplierCode: row.applyToSupplierCode,
      creditLimit: row.creditLimit,
      currencyId: row.currencyId,
      type: row.type,
    },
    totals: {
      actualPaymentTermDays: row.actualPaymentTermDays,
      previousBalance: row.previousBalance,
      currentBalance: row.currentBalance,
      accumulatedPurchases: row.accumulatedPurchases,
      lastPurchaseAt: row.lastPurchaseAt,
      lastPaymentAt: row.lastPaymentAt,
    },
    indicators: { hasEvents: row.eventsMarker === '*' },
    notes: row.notes,
    createdAt: row.createdAt,
  });
}

const statusCondition = (status: SupplierSearchCriteria['status']): string => {
  if (status === 'active') return " AND PRVBAJA = '1900-12-31'";
  if (status === 'inactive') return " AND PRVBAJA <> '1900-12-31'";
  return '';
};

const excludeIds = (ids: number[]) => ids.length ? ` AND FPRV.PRVSEQ NOT IN (${ids.map(() => '?').join(',')})` : '';

export class LegacyMysqlSuppliersDataSource implements SuppliersDataSource {
  async findByIds(ids: number[]): Promise<Map<number, Supplier>> {
    if (!ids.length) return new Map();
    const rows = await readHistory<SupplierRow>(
      `SELECT ${selectSupplierFields} FROM FPRV WHERE PRVSEQ IN (${ids.map(() => '?').join(',')})`, ids,
    );
    return new Map(rows.map((row) => [Number(row.id), toSupplier(row)]));
  }

  async findById(supplierId: number): Promise<Supplier | null> {
    const rows = await readHistory<SupplierRow>(
      `SELECT ${selectSupplierFields} FROM FPRV WHERE PRVSEQ = ? LIMIT 1`, [supplierId],
    );
    return rows[0] === undefined ? null : toSupplier(rows[0]);
  }

  findFirst(): Promise<Supplier | null> { return this.findFirstExcluding([]); }

  async findFirstExcluding(ids: number[]): Promise<Supplier | null> {
    const rows = await readHistory<SupplierRow>(
      `SELECT ${selectSupplierFields} FROM FPRV WHERE 1=1${excludeIds(ids)} ORDER BY PRVCOD, FPRV.PRVSEQ LIMIT 1`, ids,
    );
    return rows[0] === undefined ? null : toSupplier(rows[0]);
  }

  async findAdjacent(supplierId: number, direction: SupplierNavigationDirection): Promise<Supplier | null> {
    const currentRows = await readHistory<IdCodeRow>(
      'SELECT PRVSEQ AS id, PRVCOD AS code FROM FPRV WHERE PRVSEQ = ? LIMIT 1', [supplierId],
    );
    const current = currentRows[0];
    if (current === undefined) return null;
    return this.findAdjacentByCode(current.code, Number(current.id), direction, []);
  }

  async findAdjacentByCode(code: string, id: number, direction: SupplierNavigationDirection, excluded: number[]): Promise<Supplier | null> {
    const operator = direction === 'previous' ? '<' : '>';
    const order = direction === 'previous' ? 'DESC' : 'ASC';
    const rows = await readHistory<SupplierRow>(
      `SELECT ${selectSupplierFields}
         FROM FPRV
        WHERE (PRVCOD ${operator} ? OR (PRVCOD = ? AND PRVSEQ ${operator} ?))${excludeIds(excluded)}
        ORDER BY PRVCOD ${order}, FPRV.PRVSEQ ${order}
        LIMIT 1`,
      [code, code, id, ...excluded],
    );
    return rows[0] === undefined ? null : toSupplier(rows[0]);
  }

  search(criteria: SupplierSearchCriteria): Promise<SupplierSearchResult> { return this.searchExcluding(criteria, []); }

  async searchExcluding(criteria: SupplierSearchCriteria, excluded: number[]): Promise<SupplierSearchResult> {
    const searchCondition = criteria.query === undefined
      ? ''
      : ` AND (PRVCOD ${like} ? OR PRVNOM ${like} ? OR PRVRFC ${like} ?)`;
    const where = `1 = 1${statusCondition(criteria.status)}${searchCondition}${excludeIds(excluded)}`;
    const parameters = [...(criteria.query === undefined ? [] : Array<string>(3).fill(`%${criteria.query}%`)), ...excluded];
    const rows = await readHistory<SupplierRow>(
      `SELECT ${selectSupplierFields} FROM FPRV WHERE ${where}
       ORDER BY PRVCOD, FPRV.PRVSEQ LIMIT ? OFFSET ?`,
      [...parameters, criteria.limit, criteria.offset],
    );
    const counts = await readHistory<CountRow>(
      `SELECT COUNT(*) AS total FROM FPRV WHERE ${where}`, parameters,
    );
    return { items: rows.map(toSupplier), total: Number(counts[0]?.total ?? 0) };
  }
}
