import { queryEffectiveCatalog } from '../../../../general-data/catalogs/infrastructure/datasources/effective-catalog-query.js';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { readHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import { legacyMysqlPool } from '../../../../../shared/infrastructure/database/legacy-mysql-pool.js';
import type { ProductsDataSource } from '../../domain/datasources/products-data-source.js';
import type { ProductCatalogEditRules, ProductCatalogUnit } from '../../domain/datasources/product-catalog-edit-data-source.js';
import { Product, type ProductProps, type ProductType } from '../../domain/entities/product.js';
import type {
  DeleteProductResult,
  ProductCreateValues,
  ProductNavigationDirection,
  ProductSearchCriteria,
  ProductSearchResult,
  ProductWriteValues,
} from '../../domain/repositories/products-repository.js';
import { normalizeProductDate, type ProductUnit } from './product-catalog-record.js';

type LegacyProductDate = string | Buffer | null;

export interface ProductRow extends RowDataPacket {
  id: number;
  code: string;
  description: string;
  typeId: number;
  deactivatedAt: LegacyProductDate;
  familyCode: string;
  unitId: number;
  unitCode: string | null;
  unitDescription: string | null;
  catalogUnitCode: string | null;
  catalogUnitDescription: string | null;
  colorAndSize: number | null;
  hasPhoto: number;
  offerFrom: LegacyProductDate;
  offerUntil: LegacyProductDate;
  salePrice1: number;
  salePrice2: number;
  salePrice3: number;
  saleCurrency1: number;
  saleCurrency2: number;
  saleCurrency3: number;
  averageCost: number;
  lastCost: number;
  previousCost: number;
  costCurrency: number;
  adValorem: number;
  minimum: number;
  maximum: number;
  location: string;
  ean: string;
  upc: string;
  primaryAccount: string;
  secondaryAccount: string;
  costOfSalesAccount: string;
  lastPurchaseAt: LegacyProductDate;
  lastSaleAt: LegacyProductDate;
  assigned: number;
  confirmed: number;
  customerOrders: number;
  customerQuotes: number;
  supplierOrders: number;
  supplierQuotes: number;
  currentStock: number;
  previousStock: number;
  accumulatedStock: number;
  previousQuantity: number;
  accumulatedQuantity: number;
  pieceStock: number;
  salesLastSixWeeks: number;
  inventoryDays: number;
  createdAt: LegacyProductDate;
}

interface CountRow extends RowDataPacket { total: number }
interface ExistsRow extends RowDataPacket { found: number }
interface IdCodeRow extends RowDataPacket { id: number; code: string }
interface UnitRow extends RowDataPacket { code: string }
interface CatalogUnitRow extends RowDataPacket, ProductCatalogUnit { usesColorAndSize: number }
interface EditRulesRow extends RowDataPacket {
  hideCosts: number;
  hasComponents: number;
  assemblyTypeOverride: number;
  companyAlias: string;
  rootLength: number;
  colorLength: number;
  linkedUnit: number | null;
  [column: `UTALLA${number}`]: string | null;
}

export const selectProductFields = `
  FINV.ISEQ AS id,
  ICOD AS code,
  IDESCR AS description,
  ITIPO AS typeId,
  NULLIF(IBAJA, '1900-12-31') AS deactivatedAt,
  IFAM AS familyCode,
  FINV.USEQ AS unitId,
  FUNIDAD.UCOD AS unitCode,
  FUNIDAD.UDESCR AS unitDescription,
  catalog_unit.UCOD AS catalogUnitCode,
  catalog_unit.UDESCR AS catalogUnitDescription,
  FINV.ICT AS colorAndSize,
  IFOTO AS hasPhoto,
  NULLIF(IOFERDESDE, '1900-12-31') AS offerFrom,
  NULLIF(IOFERHASTA, '1900-12-31') AS offerUntil,
  ILISTA1 AS salePrice1,
  ILISTA2 AS salePrice2,
  ILISTA3 AS salePrice3,
  IMONEDA1 AS saleCurrency1,
  IMONEDA2 AS saleCurrency2,
  IMONEDA3 AS saleCurrency3,
  ILISTA4 AS averageCost,
  ILISTA5 AS lastCost,
  ILISTA6 AS previousCost,
  IMONEDA6 AS costCurrency,
  IADVALOREM AS adValorem,
  IMINIMO AS minimum,
  IMAXIMO AS maximum,
  ILOCALIZ AS location,
  IEAN AS ean,
  IUPC AS upc,
  ICTA AS primaryAccount,
  ICTADEV AS secondaryAccount,
  ICTA3 AS costOfSalesAccount,
  NULLIF(IULTCPR, '1900-12-31') AS lastPurchaseAt,
  NULLIF(IULTVTA, '1900-12-31') AS lastSaleAt,
  IASIGNADO AS assigned,
  ICONFIRMADO AS confirmed,
  IPEDCLI AS customerOrders,
  IPEDCOTIZ AS customerQuotes,
  IPEDPRV AS supplierOrders,
  IORDCOTIZ AS supplierQuotes,
  CASE WHEN (SELECT CIAOTROSDESC = 99 AND CIAKYT = 0 FROM fcia WHERE CIASEQ = 1)
    THEN 0 ELSE ISTKACT END AS currentStock,
  ISTKANT AS previousStock,
  ISTKACU AS accumulatedStock,
  ICANTAN AS previousQuantity,
  ICANTAC AS accumulatedQuantity,
  ISTKPZS AS pieceStock,
  IVTA AS salesLastSixWeeks,
  IDIASSTK AS inventoryDays,
  NULLIF(IALTA, '1900-12-31') AS createdAt
`;

// EINV#1 uses USEQ for the connected UCOD field and selects the dropdown by IUM in /239.
const productJoins = (unit: string, catalogUnit: string, candidate: string) => `FROM finv
  LEFT JOIN ${unit} ON FINV.USEQ = FUNIDAD.USEQ
  LEFT JOIN ${catalogUnit} ON catalog_unit.USEQ = (
    SELECT candidate.USEQ FROM ${candidate}
    WHERE candidate.UCOD = FINV.IUM ORDER BY candidate.USEQ LIMIT 1
  )`;
export const productSource = productJoins('funidad', 'funidad AS catalog_unit', 'funidad AS candidate');
const effectiveProductSource = productJoins('{{funidad!}}', '{{funidad!:catalog_unit}}', '{{funidad!:candidate}}');

export const legacyProductRemovalRelation = `CASE
  WHEN FINV.ISTKACT <> 0 THEN 'Existencias'
  WHEN EXISTS (SELECT 1 FROM fens WHERE EPRO=FINV.ICOD OR EART=FINV.ICOD) THEN 'fens'
  WHEN EXISTS (SELECT 1 FROM faxinv WHERE faxinv.ISEQ=FINV.ISEQ) THEN 'faxinv'
  WHEN EXISTS (SELECT 1 FROM fplin WHERE fplin.ISEQ=FINV.ISEQ) THEN 'fplin'
  WHEN EXISTS (SELECT 1 FROM fvanu2 WHERE fvanu2.ISEQ=FINV.ISEQ) THEN 'fvanu2'
  WHEN EXISTS (SELECT 1 FROM fcanu2 WHERE fcanu2.ISEQ=FINV.ISEQ) THEN 'fcanu2'
END`;

const typeFromId = (typeId: number): ProductType => {
  const types: ProductType[] = [
    'rawMaterial', 'finishedProduct', 'set', 'assembly', 'service',
  ];
  return types[typeId] ?? 'unknown';
};

const typeToId: Record<Exclude<ProductType, 'unknown'>, number> = {
  rawMaterial: 0,
  finishedProduct: 1,
  set: 2,
  assembly: 3,
  service: 4,
};

const businessDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit',
});

export const toProduct = (row: ProductRow, today = businessDateFormatter.format(new Date())): Product => {
  const offerFrom = normalizeProductDate(row.offerFrom);
  const offerUntil = normalizeProductDate(row.offerUntil);
  const props: ProductProps = {
    id: row.id,
    code: row.code,
    description: row.description,
    isActive: row.deactivatedAt === null,
    deactivatedAt: normalizeProductDate(row.deactivatedAt),
    classification: {
      type: typeFromId(row.typeId),
      familyCode: row.familyCode,
      unit: {
        id: row.unitId,
        code: row.unitCode ?? '',
        description: row.unitDescription ?? '',
        catalogOption: row.catalogUnitCode == null ? null : {
          code: row.catalogUnitCode,
          description: row.catalogUnitDescription ?? '',
        },
      },
      usesColorAndSize: (row.colorAndSize ?? 0) !== 0,
      hasPhoto: row.hasPhoto === 1,
    },
    prices: {
      hasActiveOffer: offerFrom !== null && offerUntil !== null && offerFrom <= today && offerUntil >= today,
      sale: [
        { amount: row.salePrice1, currencyId: row.saleCurrency1 },
        { amount: row.salePrice2, currencyId: row.saleCurrency2 },
        { amount: row.salePrice3, currencyId: row.saleCurrency3 },
      ],
      costs: {
        average: row.averageCost,
        last: row.lastCost,
        previous: row.previousCost,
        currencyId: row.costCurrency,
        adValorem: row.adValorem,
      },
    },
    warehouse: {
      minimum: row.minimum,
      maximum: row.maximum,
      location: row.location,
      ean: row.ean,
      upc: row.upc,
      accounts: {
        primary: row.primaryAccount,
        secondary: row.secondaryAccount,
        costOfSales: row.costOfSalesAccount,
      },
    },
    accumulated: {
      lastPurchaseAt: normalizeProductDate(row.lastPurchaseAt),
      lastSaleAt: normalizeProductDate(row.lastSaleAt),
      assigned: row.assigned,
      confirmed: row.confirmed,
      customerOrders: row.customerOrders,
      customerQuotes: row.customerQuotes,
      supplierOrders: row.supplierOrders,
      supplierQuotes: row.supplierQuotes,
      currentStock: row.currentStock,
      previousStock: row.previousStock,
      accumulatedStock: row.accumulatedStock,
      previousQuantity: row.previousQuantity,
      accumulatedQuantity: row.accumulatedQuantity,
      pieceStock: row.pieceStock,
      salesLastSixWeeks: row.salesLastSixWeeks,
      salesLastSixMonths: row.salesLastSixWeeks,
      inventoryDays: row.inventoryDays,
    },
    createdAt: normalizeProductDate(row.createdAt),
  };
  return Product.create(props);
};

const columnByField: Omit<Record<keyof ProductWriteValues, string>, 'unitId'> = {
  code: 'ICOD',
  description: 'IDESCR',
  type: 'ITIPO',
  familyCode: 'IFAM',
  usesColorAndSize: 'ICT',
  hasPhoto: 'IFOTO',
  salePrice1: 'ILISTA1',
  salePrice2: 'ILISTA2',
  salePrice3: 'ILISTA3',
  saleCurrency1: 'IMONEDA1',
  saleCurrency2: 'IMONEDA2',
  saleCurrency3: 'IMONEDA3',
  averageCost: 'ILISTA4',
  lastCost: 'ILISTA5',
  previousCost: 'ILISTA6',
  costCurrency: 'IMONEDA6',
  adValorem: 'IADVALOREM',
  minimum: 'IMINIMO',
  maximum: 'IMAXIMO',
  location: 'ILOCALIZ',
  ean: 'IEAN',
  upc: 'IUPC',
  primaryAccount: 'ICTA',
  secondaryAccount: 'ICTADEV',
  costOfSalesAccount: 'ICTA3',
  salesLastSixWeeks: 'IVTA',
  inventoryDays: 'IDIASSTK',
};

type WriteField = Exclude<keyof ProductWriteValues, 'unitId'>;
type SqlValue = string | number;

const storedValue = (field: WriteField, value: string | number | boolean): SqlValue => {
  if (field === 'type') return typeToId[value as Exclude<ProductType, 'unknown'>] ?? 0;
  if (typeof value === 'boolean') return value ? 1 : 0;
  return value;
};

const writeEntries = (
  values: ProductWriteValues,
): Array<[WriteField, string | number | boolean]> =>
  (Object.entries(values) as Array<[
    keyof ProductWriteValues,
    string | number | boolean | undefined,
  ]>)
    .filter((entry): entry is [WriteField, string | number | boolean] =>
      entry[0] !== 'unitId' && entry[1] !== undefined);

const statusCondition = (status: ProductSearchCriteria['status']): string => {
  if (status === 'active') return " AND IBAJA = '1900-12-31'";
  if (status === 'inactive') return " AND IBAJA <> '1900-12-31'";
  return '';
};

const productDependencyTables = ['faxinv', 'fplin', 'fvanu2', 'fcanu2'] as const;

export class LegacyMysqlProductsDataSource implements ProductsDataSource {
  async catalogRemovalRelation(productId: number): Promise<string | null> {
    const rows = await readHistory<{ relation: string | null }>(
      `SELECT ${legacyProductRemovalRelation} AS relation FROM FINV WHERE ISEQ=? LIMIT 1`, [productId],
    );
    return rows[0] ? rows[0].relation : 'Catálogo de origen';
  }

  async catalogRenameRelation(productId: number): Promise<string | null> {
    const rows = await readHistory<{ relation: string | null }>(
      `SELECT CASE
         WHEN EXISTS (SELECT 1 FROM FENS WHERE EPRO=FINV.ICOD OR EART=FINV.ICOD) THEN 'Ensamble'
         WHEN EXISTS (SELECT 1 FROM FPLIN WHERE FPLIN.ISEQ=FINV.ISEQ) THEN 'Partidas de pedidos'
         WHEN EXISTS (SELECT 1 FROM FLOTES WHERE FLOTES.ISEQ=FINV.ISEQ) THEN 'Lotes'
         WHEN EXISTS (SELECT 1 FROM FTIKETS WHERE TKTPROD=FINV.ICOD) THEN 'Trabajo en proceso'
         WHEN EXISTS (SELECT 1 FROM FDESCTOS WHERE DESKEY2 LIKE concat(FINV.ICOD,'+%')) THEN 'Descuentos'
       END AS relation FROM FINV WHERE ISEQ=? LIMIT 1`, [productId],
    );
    return rows[0] ? rows[0].relation : 'Catálogo de origen';
  }

  async findById(productId: number): Promise<Product | null> {
    const [rows] = await queryEffectiveCatalog<ProductRow[]>(
      `SELECT ${selectProductFields}
       ${effectiveProductSource}
       WHERE FINV.ISEQ = ?
       LIMIT 1`,
      [productId],
    );
    return rows[0] === undefined ? null : toProduct(rows[0]);
  }

  async findFirstActive(): Promise<Product | null> {
    const [rows] = await queryEffectiveCatalog<ProductRow[]>(
      `SELECT ${selectProductFields}
       ${effectiveProductSource}
       WHERE IBAJA = '1900-12-31'
       ORDER BY ICOD, FINV.ISEQ
       LIMIT 1`,
    );
    return rows[0] === undefined ? null : toProduct(rows[0]);
  }

  async search(criteria: ProductSearchCriteria, overrides?: ReadonlyMap<number, ProductWriteValues>): Promise<ProductSearchResult> {
    const parameters: Array<string | number> = [];
    const match = (column: string, field?: 'description' | 'ean' | 'upc') => {
      const edited: Array<[number, string]> = [];
      if (field && overrides) {
        for (const [id, values] of overrides) {
          if (values[field] !== undefined) edited.push([id, values[field]]);
        }
      }
      const value = edited.length
        ? `CASE FINV.ISEQ ${edited.map(() => 'WHEN ? THEN ?').join(' ')} ELSE ${column} END`
        : column;
      for (const [id, value] of edited) parameters.push(id, value);
      parameters.push(`%${criteria.query}%`);
      return `UPPER(${value}) LIKE UPPER(?)`;
    };
    const searchCondition = criteria.query === undefined ? '' : ` AND (${[
      match('ICOD'), match('IDESCR', 'description'), match('IEAN', 'ean'), match('IUPC', 'upc'),
    ].join(' OR ')})`;
    const where = `1 = 1${statusCondition(criteria.status)}${searchCondition}`;
    const [rows] = await queryEffectiveCatalog<ProductRow[]>(
      `SELECT ${selectProductFields}
       ${effectiveProductSource}
       WHERE ${where}
       ORDER BY ICOD
       LIMIT ? OFFSET ?`,
      [...parameters, criteria.limit, criteria.offset],
    );
    const [countRows] = await legacyMysqlPool.execute<CountRow[]>(
      `SELECT COUNT(*) AS total FROM finv WHERE ${where}`,
      parameters,
    );
    const today = businessDateFormatter.format(new Date());
    return { items: rows.map((row) => toProduct(row, today)), total: countRows[0]?.total ?? 0 };
  }

  async findAdjacent(
    productId: number,
    direction: ProductNavigationDirection,
  ): Promise<Product | null> {
    const [currentRows] = await legacyMysqlPool.execute<IdCodeRow[]>(
      'SELECT ISEQ AS id, ICOD AS code FROM finv WHERE ISEQ = ? LIMIT 1',
      [productId],
    );
    const current = currentRows[0];
    if (current === undefined) return null;
    const operator = direction === 'previous' ? '<' : '>';
    const order = direction === 'previous' ? 'DESC' : 'ASC';
    const [rows] = await queryEffectiveCatalog<ProductRow[]>(
      `SELECT ${selectProductFields}
       ${effectiveProductSource}
       WHERE ICOD ${operator} ?
       ORDER BY ICOD ${order}, FINV.ISEQ ${order}
       LIMIT 1`,
      [current.code],
    );
    return rows[0] === undefined ? null : toProduct(rows[0]);
  }

  async codeExists(code: string, excludingProductId?: number): Promise<boolean> {
    const [rows] = await legacyMysqlPool.execute<ExistsRow[]>(
      excludingProductId === undefined
        ? 'SELECT 1 AS found FROM finv WHERE ICOD = ? LIMIT 1'
        : 'SELECT 1 AS found FROM finv WHERE ICOD = ? AND ISEQ <> ? LIMIT 1',
      excludingProductId === undefined ? [code] : [code, excludingProductId],
    );
    return rows.length > 0;
  }

  async unitExists(unitId: number): Promise<boolean> {
    const [rows] = await queryEffectiveCatalog<ExistsRow[]>(
      'SELECT 1 AS found FROM {{funidad}} WHERE USEQ = ? AND UINACTIVO=0 LIMIT 1',
      [unitId],
    );
    return rows.length > 0;
  }

  async listUnits(): Promise<ProductCatalogUnit[]> {
    return (await this.catalogUnits()).map(({ id, code, description }) => ({ id, code, description }));
  }

  async catalogUnits(filter?: { id: number; includeInactive?: boolean } | { code: string }): Promise<ProductUnit[]> {
    const lookup = filter && 'id' in filter ? { where: ' AND USEQ=?', value: filter.id }
      : filter ? { where: ' AND UCOD=?', value: filter.code } : null;
    const includeInactive = filter && 'includeInactive' in filter && filter.includeInactive;
    const source = includeInactive ? '{{funidad!}}' : '{{funidad}}';
    const [rows] = await queryEffectiveCatalog<CatalogUnitRow[]>(
      `SELECT USEQ AS id, UCOD AS code, UDESCR AS description, UTIPO<>0 AS "usesColorAndSize"
       FROM ${source} WHERE USEQ>0${includeInactive ? '' : ' AND UINACTIVO=0'}${lookup?.where ?? ''}
       ORDER BY UCOD,USEQ`, lookup ? [lookup.value] : [], undefined, true,
    );
    return rows.map(({ id, code, description, usesColorAndSize }) => ({ id: Number(id), code, description, usesColorAndSize: Boolean(usesColorAndSize) }));
  }

  async getEditRules(code: string, unitId: number): Promise<ProductCatalogEditRules> {
    const sizes = (start: number) => Array.from({ length: 8 }, (_, index) => `UTALLA${start + index}` as const);
    const [sizesA, sizesB] = [sizes(11), sizes(19)];
    const [rows] = await queryEffectiveCatalog<EditRulesRow[]>(
      `SELECT COALESCE(CIANOCOSTOS, 0) AS "hideCosts",
        EXISTS (SELECT 1 FROM fens WHERE EPRO = ?) AS "hasComponents",
        COALESCE(SUBSTRING(CIAPLUGS, 11, 1), '') <> 'X' AS "assemblyTypeOverride",
        CIAALIAS AS "companyAlias", CIARAIZ AS "rootLength", CIATALLA AS "colorLength", u.USEQ AS "linkedUnit",
        ${[...sizesA, ...sizesB].map((column) => `u.${column} AS "${column}"`).join(', ')}
       FROM fcia LEFT JOIN {{funidad!::u}} ON u.USEQ = ? WHERE CIASEQ = 1`, [code, unitId], undefined, true,
    );
    const row = rows[0];
    if (!row) return { hideCosts: false, hasComponents: false, assemblyTypeOverride: false };
    const rootLength = Number(row.rootLength ?? 0);
    const colorLength = Number(row.colorLength ?? 0);
    const suffix = code.slice(rootLength + colorLength);
    const matchesSize = (columns: typeof sizesA) => columns.some((column) => (row[column] ?? '') === suffix);
    const rowCode = matchesSize(sizesA) ? 'A' : matchesSize(sizesB) ? 'B' : '';
    return {
      hideCosts: Number(row.hideCosts) !== 0,
      hasComponents: Boolean(row.hasComponents),
      assemblyTypeOverride: Boolean(row.assemblyTypeOverride),
      colorCode: rootLength === 0 || row.companyAlias === 'POLITEXTIL' ? '' : code.slice(rootLength, rootLength + colorLength),
      ...(row.linkedUnit === null ? {} : { rowCode }),
    };
  }

  async accountingAccountExists(account: string): Promise<boolean> {
    const [rows] = await legacyMysqlPool.execute<ExistsRow[]>(
      'SELECT 1 AS found FROM fbenc WHERE BCOD = ? LIMIT 1',
      [account],
    );
    return rows.length > 0;
  }

  private async unitCode(unitId: number): Promise<string> {
    const [rows] = await queryEffectiveCatalog<UnitRow[]>(
      'SELECT UCOD AS code FROM {{funidad}} WHERE USEQ = ? AND UINACTIVO=0 LIMIT 1',
      [unitId],
    );
    return rows[0]?.code ?? '';
  }

  async create(values: ProductCreateValues): Promise<Product> {
    const unitId = values.unitId ?? 1;
    const unitCode = await this.unitCode(unitId);
    const normalized: ProductCreateValues = {
      ...values,
      type: values.type ?? 'rawMaterial',
    };
    const entries = writeEntries(normalized);
    const columns = entries.map(([field]) => columnByField[field]);
    const parameters = entries.map(([field, value]) => storedValue(field, value));
    const placeholders = entries.map(() => '?');
    const [result] = await legacyMysqlPool.execute<ResultSetHeader>(
      `INSERT INTO finv
         (${columns.join(', ')}, USEQ, IUM, ILOTE, ICANTCAJA, IBODEGA,
          IFECHACAMBIO, IALTA, IUM2, IUM2FACTOR, IRENGLON, IEDIEMP,
          IFECHACAMBIOPR)
       VALUES
         (${placeholders.join(', ')}, ?, ?, 1, 1, 1,
          CURDATE(), CURDATE(), ?, 1, 'A', 'BX', CURDATE())`,
      [...parameters, unitId, unitCode, unitCode],
    );
    const product = await this.findById(result.insertId);
    if (product === null) throw new Error('No fue posible recuperar el producto creado');
    return product;
  }

  async update(productId: number, values: ProductWriteValues): Promise<Product | null> {
    const entries = writeEntries(values);
    const assignments = entries.map(([field]) => `${columnByField[field]} = ?`);
    const parameters = entries.map(([field, value]) => storedValue(field, value));
    if (values.unitId !== undefined) {
      const unitCode = await this.unitCode(values.unitId);
      assignments.push('USEQ = ?', 'IUM = ?', 'IUM2 = ?');
      parameters.push(values.unitId, unitCode, unitCode);
    }
    if (assignments.length === 0) return this.findById(productId);
    await legacyMysqlPool.execute<ResultSetHeader>(
      `UPDATE finv
       SET ${assignments.join(', ')}, IFECHACAMBIO = CURDATE()
       WHERE ISEQ = ?`,
      [...parameters, productId],
    );
    return this.findById(productId);
  }

  async delete(productId: number): Promise<DeleteProductResult> {
    const connection = await legacyMysqlPool.getConnection();
    try {
      await connection.beginTransaction();
      const [productRows] = await connection.execute<IdCodeRow[]>(
        'SELECT ISEQ AS id, ICOD AS code FROM finv WHERE ISEQ = ? LIMIT 1 FOR UPDATE',
        [productId],
      );
      const product = productRows[0];
      if (product === undefined) {
        await connection.rollback();
        return { status: 'not-found' };
      }

      const [assemblyRows] = await connection.execute<ExistsRow[]>(
        'SELECT 1 AS found FROM fens WHERE EPRO = ? OR EART = ? LIMIT 1',
        [product.code, product.code],
      );
      if (assemblyRows.length > 0) {
        await connection.rollback();
        return { status: 'in-use', relation: 'fens' };
      }

      for (const table of productDependencyTables) {
        const [rows] = await connection.execute<ExistsRow[]>(
          `SELECT 1 AS found FROM ${table} WHERE ISEQ = ? LIMIT 1`,
          [productId],
        );
        if (rows.length > 0) {
          await connection.rollback();
          return { status: 'in-use', relation: table };
        }
      }

      await connection.execute<ResultSetHeader>('DELETE FROM falm WHERE ISEQ = ?', [productId]);
      await connection.execute<ResultSetHeader>('DELETE FROM finv WHERE ISEQ = ?', [productId]);
      await connection.commit();
      return { status: 'deleted' };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }
}
