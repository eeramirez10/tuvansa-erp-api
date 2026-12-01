import { readHistory, usePostgresHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import { legacyReceiptSupplierSearch } from '../../../../purchasing/purchase-receptions/infrastructure/datasources/legacy-receipt-supplier-search.js';
import { readReceiptSupplierChanges, type ReceiptSupplierChange } from '../../../../purchasing/purchase-receptions/infrastructure/datasources/purchase-reception-supplier-change-reads.js';
import type { MovementsDataSource } from '../../domain/datasources/movements-data-source.js';
import type { MovementDocument, MovementHeader, MovementLine } from '../../domain/entities/inventory-movement.js';
import type { MovementSearchCriteria, MovementSearchResult } from '../../domain/repositories/movements-repository.js';

type HeaderRow = MovementHeader;
interface DetailRow extends HeaderRow { comment: string | null }
type LineRow = Omit<MovementLine, 'pieces'>;
type CountRow = { total: number };

const headerFields = (supplierCode = 'FPRV.PRVCOD') => `
  FDOC.DSEQ AS id,
  COALESCE(FDOC.DNUM, '') AS document,
  FDOC.DFECHA AS date,
  COALESCE(FDOC.DREFER, '') AS reference,
  COALESCE(FDOC.DREFERELLOS, '') AS reference2,
  COALESCE(FDOC.DALMACEN, '') AS warehouse,
  COALESCE(${supplierCode}, '') AS "supplierCode",
  COALESCE(FCLI.CLICOD, '') AS "customerCode",
  COALESCE(FCLI.CLINOM, '') AS "customerName",
  COALESCE(FDOC.DITIPMV, '') AS type,
  FDOC.DEST AS status,
  FDOC.DMULTICIA AS company,
  FDOC.DIUSEQ AS "userId",
  FDOC.DESINV AS "inventoryFlag",
  FDOC.DESFACT AS "billingFlag"
`;

const headers = `FROM FDOC
  LEFT JOIN FCLI ON FCLI.CLISEQ = FDOC.CLISEQ
  LEFT JOIN FPRV ON FPRV.PRVSEQ = FDOC.PRVSEQ`;

const searchLimit = 1000;

const lineFields = `
  FAXINV.AISEQ AS id,
  FAXINV.ISEQ AS "productId",
  COALESCE(FINV.ICOD, '') AS "productCode",
  COALESCE(FINV.IDESCR, '') AS description,
  COALESCE(FAXINV.AICANT, 0) AS quantity,
  COALESCE(FAXINV.AIUNIDAD, '') AS unit,
  COALESCE(FAXINV.AICOSTO, 0) AS cost,
  COALESCE(FAXINV.AIPZAS, '') AS "piecesText",
  COALESCE(FAXINV.AIALMACEN, '') AS warehouse,
  COALESCE(FAXINV.AITIPMV, '') AS type,
  FAXINV.LOSEQ AS "lotId",
  FAXINV.AIUSEQ AS "userId"
`;

const numericHeader = (header: MovementHeader): MovementHeader => ({
  ...header, id: Number(header.id), status: Number(header.status), company: Number(header.company),
  userId: Number(header.userId), inventoryFlag: Number(header.inventoryFlag), billingFlag: Number(header.billingFlag),
});

const prefix = (value: string): string => value.replace(/[!%_]/g, '!$&') + '%';

export class LegacyMysqlMovementsDataSource implements MovementsDataSource {
  constructor(private readonly supplierChanges = () => readReceiptSupplierChanges({ historical: true })) {}

  async search(criteria: MovementSearchCriteria): Promise<MovementSearchResult> {
    const conditions = ['FDOC.DESINV = 1'];
    const parameters: string[] = [];
    if (![criteria.document, criteria.reference, criteria.reference2, criteria.warehouse, criteria.supplier, criteria.customer, criteria.date]
      .some((value) => value !== undefined)) return { items: [], total: 0 };
    const supplier = legacyReceiptSupplierSearch(await this.supplierChanges(), undefined, usePostgresHistory());
    if (usePostgresHistory()) conditions.push('FDOC.DMULTICIA IN (0,1)');
    const filters = [
      ['FDOC.DNUM', criteria.document],
      ['FDOC.DREFER', criteria.reference],
      ['FDOC.DREFERELLOS', criteria.reference2],
      ['FDOC.DALMACEN', criteria.warehouse],
      [supplier.code, criteria.supplier],
      ['FCLI.CLICOD', criteria.customer],
    ] as const;
    for (const [field, value] of filters) {
      if (value === undefined) continue;
      conditions.push(`${field} ${usePostgresHistory() ? 'ILIKE' : 'LIKE'} ? ESCAPE '!'`);
      parameters.push(prefix(value));
    }
    if (criteria.date !== undefined) {
      conditions.push('FDOC.DFECHA = ?');
      parameters.push(criteria.date);
    }
    if (parameters.length === 0) return { items: [], total: 0 };
    const sortFields = [
      ['FDOC.DFECHA', criteria.date],
      ['FDOC.DREFER', criteria.reference],
      ['FDOC.DREFERELLOS', criteria.reference2],
      [supplier.code, criteria.supplier],
      ['FCLI.CLICOD', criteria.customer],
    ] as const;
    const sort = sortFields.find(([, value]) => value !== undefined)?.[0] ?? 'FDOC.DNUM';
    const limit = Math.max(0, Math.min(criteria.limit, searchLimit - criteria.offset));
    const scope = `${headers} ${supplier.join} WHERE ${conditions.join(' AND ')}`;
    const rows = await readHistory<HeaderRow>(
      `SELECT ${headerFields(supplier.code)} ${scope}
       ORDER BY ${sort}, FDOC.DSEQ LIMIT ? OFFSET ?`,
      [...supplier.values, ...parameters, limit, criteria.offset],
    );
    const count = await readHistory<CountRow>(
      `SELECT COUNT(*) AS total FROM (SELECT 1 ${scope} LIMIT ?) AS matched`,
      [...supplier.values, ...parameters, searchLimit],
    );
    return { items: rows.map(numericHeader), total: Number(count[0]?.total ?? 0) };
  }

  async findById(id: number, changes: ReceiptSupplierChange[] = []): Promise<MovementDocument | null> {
    const supplier = legacyReceiptSupplierSearch(changes, undefined, usePostgresHistory());
    const result = await readHistory<DetailRow>(
      `SELECT ${headerFields(supplier.code)},
        (SELECT FCOMENT.COML1 FROM FCOMENT WHERE FCOMENT.COMSEQFACT = FDOC.DSEQ
         ORDER BY FCOMENT.COMSEQ LIMIT 1) AS comment
       ${headers} ${supplier.join} WHERE FDOC.DSEQ = ?${usePostgresHistory() ? ' AND FDOC.DMULTICIA IN (0,1)' : ''} LIMIT 1`,
      [...supplier.values, id],
    );
    const row = result[0];
    if (!row) return null;
    const { comment, ...header } = row;
    const lineRows = await readHistory<LineRow>(
      `SELECT ${lineFields}
       FROM FAXINV LEFT JOIN FINV ON FINV.ISEQ = FAXINV.ISEQ
       WHERE FAXINV.DSEQ = ? ORDER BY FAXINV.AISEQ`,
      [id],
    );
    const totals = { quantity: 0, cost: 0 };
    const lines = lineRows.map((row): MovementLine => {
      const line = { ...row, id: Number(row.id), productId: Number(row.productId), quantity: Number(row.quantity),
        cost: Number(row.cost), lotId: Number(row.lotId), userId: Number(row.userId) };
      totals.quantity += line.quantity;
      totals.cost += line.quantity * line.cost;
      const pieces = Number(line.piecesText);
      return { ...line, pieces: Number.isFinite(pieces) ? pieces : 0 };
    });
    return { header: numericHeader(header), lines, totals, ...(comment?.trim() ? { comment: comment.trim() } : {}) };
  }
}
