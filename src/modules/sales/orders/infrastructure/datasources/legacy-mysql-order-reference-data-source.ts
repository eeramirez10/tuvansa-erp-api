import { queryEffectiveMovementTypes } from '../../../../general-data/movement-types/infrastructure/datasources/effective-movement-query.js';
import type { RowDataPacket } from 'mysql2';
import { env } from '../../../../../config/env.js';
import { legacyMysqlPool } from '../../../../../shared/infrastructure/database/legacy-mysql-pool.js';
import { ConflictError } from '../../../../../shared/domain/errors/conflict-error.js';
import { orderNumberPattern, type OrderNumberSeries } from '../../domain/entities/order-number-series.js';
import { NotFoundError } from '../../../../../shared/domain/errors/not-found-error.js';
import { clientCatalogRecord } from '../../../../accounts-receivable/clients/infrastructure/datasources/postgres-client-catalog.js';
import { catalogProductsById } from '../../../../inventories/products/infrastructure/datasources/product-catalog-references.js';
import type { OrderAuthorizationCost, OrderReferenceDataSource } from '../../domain/datasources/order-reference-data-source.js';
import type { CaptureCustomerSearchCriteria, CaptureProductSearchCriteria } from '../../domain/repositories/order-capture-repository.js';
import { LegacyMysqlOrderCaptureDataSource } from './legacy-mysql-order-capture-data-source.js';
import { readDocumentBranch } from '../../../../companies/infrastructure/datasources/mysql-document-branch.js';

// Read-only reference port. No capture/create/update/delete method is exposed here.
export class LegacyMysqlOrderReferenceDataSource implements OrderReferenceDataSource {
  private readonly source = new LegacyMysqlOrderCaptureDataSource();
  constructor(private readonly warehouseCodes: readonly string[] = env.SALES_ORDER_WAREHOUSES,
    private readonly pilotCode = env.MEXICO_WEB_SALES_SERIES,
    private readonly omnisSeries: { code: string; lastNumber: number | undefined } = {
      code: env.MEXICO_WEB_SALES_OMNIS_SERIES, lastNumber: env.MEXICO_WEB_SALES_OMNIS_LAST_NUMBER,
    }) {}
  async options(companyId = 1) {
    const warehouseCodes = companyId === 1 ? this.warehouseCodes : [(await readDocumentBranch(companyId)).warehouse];
    return this.source.referenceOptions(warehouseCodes, companyId, companyId === 1 && Boolean(this.pilotCode || this.omnisSeries.code));
  }

  async orderNumberSeries(companyId: number): Promise<OrderNumberSeries> {
    // Alta nativa MPED/31 y contexto de MMULTICIAS/21. La multicía aporta la clave de pedido.
    const pilotCode = companyId === 1 ? this.pilotCode : '';
    const omnisCode = companyId === 1 ? this.omnisSeries.code : '';
    const orderType = pilotCode || (await readDocumentBranch(companyId)).orderType;
    if (omnisCode && orderType.toUpperCase() !== omnisCode) {
      throw new ConflictError('La serie de Ventas web ya no coincide con el tipo de pedido de OMNIS México.', 'ORDER_OMNIS_SERIES_CHANGED');
    }
    if (companyId !== 1 && orderType && [this.pilotCode, this.omnisSeries.code].includes(orderType.toUpperCase())) throw this.seriesInUse();
    const [[movement]] = await queryEffectiveMovementTypes<(RowDataPacket & {
      code: string; description: string; counter: number; width: number; taxPercentage: number;
    })[]>(
      `SELECT TICLA AS code,TIDESCR AS description,TINUM AS counter,TICEROS AS width,TIIVA0 AS taxPercentage
       FROM {{FTIPMV}} mt WHERE TIMULTICIA IN (0,?) AND TIMODULO=3 AND TICLA=?
       ORDER BY TIMULTICIA DESC,TISEQ LIMIT 1`,
      [companyId, orderType], { company: companyId, modules: [3], codes: [orderType] },
    );
    if (!orderType || !movement) throw new ConflictError(
      `El tipo de pedido ${orderType || '(sin clave)'} no está configurado en el catálogo para esta multicía.`, 'ORDER_MOVEMENT_MISSING');

    const code = movement.code.trim().toUpperCase();
    const width = Number(movement.width);
    const counter = Number(movement.counter);
    const digits = width - code.length;
    if (!/^[A-Z]+$/.test(code) || !Number.isInteger(width) || width > 15 || digits < 1
      || movement.counter == null || !Number.isSafeInteger(counter) || counter < 0) {
      throw new ConflictError('El formato del tipo de movimiento de pedidos no es válido.', 'ORDER_NUMBER_FORMAT_INVALID');
    }

    const taxPercentage = Number(movement.taxPercentage);
    if ((pilotCode || omnisCode) && (movement.taxPercentage == null || !Number.isFinite(taxPercentage))) {
      throw new ConflictError('El tipo de movimiento web requiere un IVA válido.', 'ORDER_MOVEMENT_TAX_INVALID');
    }
    const series = { code, description: movement.description, taxPercentage, digits };
    if (pilotCode) {
      // Derivada: la serie del piloto se crea en el catálogo web y debe ser exclusiva.
      const [[collision]] = await legacyMysqlPool.execute<RowDataPacket[]>(
        `SELECT 1 FROM FTIPMV WHERE UPPER(TRIM(TICLA))=?
         UNION ALL SELECT 1 FROM FALMCAT WHERE CATTIPO='CIA' AND UPPER(TRIM(CATMCIATMP))=?
         UNION ALL SELECT 1 FROM FPENC WHERE PENUM LIKE ? AND PENUM REGEXP ? LIMIT 1`,
        [code, code, `${code}%`, `^${code}[0-9]+$`],
      );
      if (collision) throw this.seriesInUse();
      return { ...series, lastNumber: counter, webOnly: true };
    }
    if (omnisCode) {
      const legacyNumber = await this.omnisHandoffNumber(companyId, code);
      return { ...series, lastNumber: Math.max(counter, legacyNumber), webOnly: true };
    }

    // Derivada. PENUM es un identificador compartido, incluso para folios históricos de otra compañía.
    const [[historical]] = await legacyMysqlPool.execute<(RowDataPacket & { number: string })[]>(
      'SELECT PENUM AS number FROM FPENC WHERE PENUM LIKE ? AND PENUM REGEXP ? ORDER BY PENUM DESC LIMIT 1',
      [`${code}%`, orderNumberPattern(code, digits)],
    );
    const lastNumber = Math.max(counter, historical ? Number(historical.number.slice(code.length)) : 0);
    return { ...series, lastNumber };
  }

  private async omnisHandoffNumber(companyId: number, code: string) {
    // Derivada. Lee el contador original y el historial de todos los anchos de la serie.
    const [[native]] = await legacyMysqlPool.execute<(RowDataPacket & {
      counter: number | null; lastFolio: number | string | null; shared: number;
    })[]>(
      `SELECT TINUM AS counter,
         (SELECT MAX(CAST(SUBSTRING(PENUM,?) AS UNSIGNED)) FROM FPENC WHERE PENUM LIKE ? AND PENUM REGEXP ?) AS lastFolio,
         EXISTS(SELECT 1 FROM FALMCAT WHERE CATTIPO='CIA' AND UPPER(TRIM(CATMCIATMP))=?
           AND CATKEY<>CONCAT('CIA',?)) AS shared
       FROM FTIPMV WHERE TIMULTICIA IN (0,?) AND TIMODULO=3 AND TICLA=?
       ORDER BY TIMULTICIA DESC,TISEQ LIMIT 1`,
      [code.length + 1, `${code}%`, `^${code}[0-9]+$`, code, companyId, companyId, code],
    );
    if (native?.shared) throw new ConflictError('Otra multicía utiliza la serie de pedidos de OMNIS.', 'ORDER_OMNIS_SERIES_SHARED');
    const lastNumber = native?.counter == null ? undefined : Math.max(Number(native.counter), Number(native.lastFolio ?? 0));
    if (lastNumber === undefined || lastNumber !== this.omnisSeries.lastNumber) {
      throw new ConflictError('El consecutivo de OMNIS difiere del último folio confirmado para Ventas web.', 'ORDER_OMNIS_SERIES_MOVED');
    }
    return lastNumber;
  }

  private seriesInUse() {
    return new ConflictError('La clave web de Ventas ya está en uso en OMNIS.', 'ORDER_WEB_SERIES_IN_USE');
  }

  customer(code: string) { return this.source.customer(code); }
  searchCustomers(criteria: CaptureCustomerSearchCriteria, limit: number) { return this.source.searchCustomers(criteria, limit); }
  searchProducts(criteria: CaptureProductSearchCriteria, warehouse: string, limit: number) { return this.source.searchProducts(criteria, warehouse, limit); }
  productFamilies() { return this.source.productFamilies(); }
  product(code: string, warehouse: string, type: string, customerCode: string, companyId?: number) {
    return this.source.product(code, warehouse, type, customerCode, companyId);
  }
  async canAuthorizeCustomer(id: number): Promise<boolean> {
    const client = await clientCatalogRecord(id);
    if (client?.deleted || client?.blocked === true) return false;
    if (client && !client.legacy) return client.blocked === false || client.document.isActive;

    // Derivada: mismos criterios de elegibilidad que en la captura de pedidos.
    type CustomerRow = RowDataPacket & { active: number; restrictedToPos: number };
    const [[customer]] = await legacyMysqlPool.execute<CustomerRow[]>(
      "SELECT CLIBAJA='1900-12-31' AS active, CLISOLOPOS=2 AS restrictedToPos FROM FCLI WHERE CLISEQ=?",
      [id],
    );
    return !!customer && !customer.restrictedToPos && (client?.blocked === false || Boolean(customer.active));
  }
  async authorizationCosts(productIds: number[]): Promise<ReadonlyMap<number, OrderAuthorizationCost>> {
    if (!productIds.length) return new Map();
    type CostRow = RowDataPacket & { id: number; currency: number; pesoCost: number | null; dollarCost: number | null };
    // Derivada: consulta en lote de las mismas listas de costo que usa Captura.
    const [[rows], catalog] = await Promise.all([
      legacyMysqlPool.query<CostRow[]>(
        'SELECT ISEQ AS id, IMONEDA1 AS currency, ILISTA5 AS pesoCost, ILISTA6 AS dollarCost FROM FINV WHERE ISEQ IN (?)',
        [productIds],
      ),
      catalogProductsById(productIds),
    ]);
    const legacy = new Map(rows.map((row) => [row.id, row]));
    const costs = new Map<number, OrderAuthorizationCost>();
    for (const id of productIds) {
      const reference = catalog.get(id);
      if (reference?.deleted || reference?.document.isActive === false) continue;
      const base = legacy.get(id);
      const prices = reference && (reference.revision > 0 || !base) ? reference.document.prices : undefined;
      const currency = prices?.sale[0]?.currencyId ?? base?.currency;
      if (currency !== 1 && currency !== 2) continue;
      const cost = currency === 1 ? (prices ? prices.costs.last : base?.pesoCost)
        : (prices ? prices.costs.previous : base?.dollarCost);
      if (cost != null && Number.isFinite(cost) && cost >= 0) costs.set(id, { cost, costCurrencyId: currency });
    }
    return costs;
  }
  async customerById(id: number) {
    const record = await clientCatalogRecord(id);
    if (record) return this.customer(record.document.code);
    const [rows] = await legacyMysqlPool.execute<(RowDataPacket & {code:string})[]>('SELECT CLICOD AS code FROM FCLI WHERE CLISEQ=? LIMIT 1',[id]);
    if (!rows[0]) throw new NotFoundError('Cliente');
    return this.customer(rows[0].code);
  }
  async productCodeById(id: number) {
    const product = (await catalogProductsById([id])).get(id);
    if (product?.deleted || product?.document.isActive === false) throw new NotFoundError('Producto');
    if (product) return product.document.code;
    const [rows] = await legacyMysqlPool.execute<(RowDataPacket & {code:string})[]>('SELECT ICOD AS code FROM FINV WHERE ISEQ=? LIMIT 1',[id]);
    if (!rows[0]) throw new NotFoundError('Producto');
    return rows[0].code;
  }
  async hasInvoices(number: string) {
    const [rows] = await legacyMysqlPool.execute<RowDataPacket[]>('SELECT DSEQ FROM FDOC WHERE DREFER=? AND DEST=0 LIMIT 1',[number]);
    return rows.length > 0;
  }
}
