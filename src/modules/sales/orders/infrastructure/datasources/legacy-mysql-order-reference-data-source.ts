import { queryEffectiveMovementTypes } from '../../../../general-data/movement-types/infrastructure/datasources/effective-movement-query.js';
import type { RowDataPacket } from 'mysql2';
import { env } from '../../../../../config/env.js';
import { historyNumbers, readHistory, usePostgresHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import { ConflictError } from '../../../../../shared/domain/errors/conflict-error.js';
import { orderNumberPattern, type OrderNumberSeries } from '../../domain/entities/order-number-series.js';
import { NotFoundError } from '../../../../../shared/domain/errors/not-found-error.js';
import { clientCatalogRecord } from '../../../../accounts-receivable/clients/infrastructure/datasources/postgres-client-catalog.js';
import { catalogProductsById } from '../../../../inventories/products/infrastructure/datasources/product-catalog-references.js';
import type { OrderAuthorizationCost, OrderReferenceDataSource } from '../../domain/datasources/order-reference-data-source.js';
import type { CaptureCustomerSearchCriteria, CaptureProductSearchCriteria } from '../../domain/repositories/order-capture-repository.js';
import { LegacyMysqlOrderCaptureDataSource } from './legacy-mysql-order-capture-data-source.js';
import { readDocumentBranch } from '../../../../companies/infrastructure/datasources/mysql-document-branch.js';
import {
  assertOmnisSeriesCode, readOmnisSeries, validateOmnisSeries,
} from '../../../../general-data/movement-types/infrastructure/datasources/mysql-omnis-series.js';

// Read-only reference port. No capture/create/update/delete method is exposed here.
export class LegacyMysqlOrderReferenceDataSource implements OrderReferenceDataSource {
  private readonly source = new LegacyMysqlOrderCaptureDataSource();
  constructor(private readonly warehouseCodes: readonly string[] = env.SALES_ORDER_WAREHOUSES,
    private readonly pilotCode = env.MEXICO_WEB_SALES_SERIES,
    private readonly omnisSeries: { code: string; lastNumber: number | undefined } = {
      code: env.MEXICO_WEB_SALES_OMNIS_SERIES, lastNumber: env.MEXICO_WEB_SALES_OMNIS_LAST_NUMBER,
    },
    private readonly independentPrefix = env.MEXICO_WEB_SALES_FOLIO_PREFIX) {}
  async options(companyId = 1) {
    const warehouseCodes = companyId === 1 ? this.warehouseCodes : [(await readDocumentBranch(companyId)).warehouse];
    return this.source.referenceOptions(warehouseCodes, companyId,
      companyId === 1 && Boolean(this.pilotCode || this.omnisSeries.code || this.independentPrefix));
  }

  async orderNumberSeries(companyId: number): Promise<OrderNumberSeries> {
    // Alta nativa MPED/31 y contexto de MMULTICIAS/21. La multicía aporta la clave de pedido.
    const pilotCode = companyId === 1 ? this.pilotCode : '';
    const omnisCode = companyId === 1 ? this.omnisSeries.code : '';
    const folioPrefix = companyId === 1 ? this.independentPrefix : '';
    const orderType = pilotCode || (await readDocumentBranch(companyId)).orderType;
    if (omnisCode) assertOmnisSeriesCode('sales', orderType, omnisCode);
    if (companyId !== 1 && orderType &&
        [this.pilotCode, this.omnisSeries.code, this.independentPrefix].includes(orderType.toUpperCase())) throw this.seriesInUse();
    const numberFields = folioPrefix ? '' : ',TINUM AS counter,TICEROS AS width';
    const [[movement]] = await queryEffectiveMovementTypes<(RowDataPacket & {
      code: string; description: string; counter?: number | null; width?: number | null; taxPercentage: number | null;
    })[]>(
      `SELECT TICLA AS code,TIDESCR AS description,TIIVA0 AS "taxPercentage"${numberFields}
       FROM {{FTIPMV}} mt WHERE TIMULTICIA IN (0,?) AND TIMODULO=3 AND TICLA=?
       ORDER BY TIMULTICIA DESC,TISEQ LIMIT 1`,
      [companyId, orderType], { company: companyId, modules: [3], codes: [orderType] }, true,
    );
    if (!orderType || !movement) throw new ConflictError(
      `El tipo de pedido ${orderType || '(sin clave)'} no está configurado en el catálogo para esta multicía.`, 'ORDER_MOVEMENT_MISSING');

    const code = movement.code.trim().toUpperCase();
    const taxPercentage = Number(movement.taxPercentage);
    if ((pilotCode || omnisCode || folioPrefix) && (movement.taxPercentage == null || !Number.isFinite(taxPercentage))) {
      throw new ConflictError('El tipo de movimiento web requiere un IVA válido.', 'ORDER_MOVEMENT_TAX_INVALID');
    }
    const salesType = { code, description: movement.description, taxPercentage };
    if (folioPrefix) {
      await this.assertUnusedWebPrefix(folioPrefix);
      return { ...salesType, folioPrefix, digits: 6, lastNumber: 0, webOnly: true };
    }

    const width = Number(movement.width);
    const counter = Number(movement.counter);
    const digits = width - code.length;
    if (!/^[A-Z]+$/.test(code) || !Number.isInteger(width) || width > 15 || digits < 1
      || movement.counter == null || !Number.isSafeInteger(counter) || counter < 0) {
      throw new ConflictError('El formato del tipo de movimiento de pedidos no es válido.', 'ORDER_NUMBER_FORMAT_INVALID');
    }

    const series = { ...salesType, digits };
    const regexOperator = usePostgresHistory() ? '~' : 'REGEXP';
    if (pilotCode) {
      await this.assertUnusedWebPrefix(code);
      return { ...series, lastNumber: counter, webOnly: true };
    }
    if (omnisCode) {
      const legacyNumber = validateOmnisSeries('sales', await readOmnisSeries('sales', code), this.omnisSeries.lastNumber);
      return { ...series, lastNumber: Math.max(counter, legacyNumber), webOnly: true };
    }

    // Derivada. PENUM es un identificador compartido, incluso para folios históricos de otra compañía.
    const [historical] = await readHistory<{ number: string }>(
      `SELECT PENUM AS number FROM FPENC WHERE PENUM LIKE ? AND PENUM ${regexOperator} ? ORDER BY PENUM DESC LIMIT 1`,
      [`${code}%`, orderNumberPattern(code, digits)],
    );
    const lastNumber = Math.max(counter, historical ? Number(historical.number.slice(code.length)) : 0);
    return { ...series, lastNumber };
  }

  private async assertUnusedWebPrefix(prefix: string) {
    const regex = usePostgresHistory() ? '~' : 'REGEXP';
    const [collision] = await readHistory<RowDataPacket>(
      `SELECT 1 FROM FTIPMV WHERE UPPER(TRIM(TICLA))=?
       UNION ALL SELECT 1 FROM FALMCAT WHERE CATTIPO='CIA' AND UPPER(TRIM(CATMCIATMP))=?
       UNION ALL SELECT 1 FROM FPENC WHERE PENUM LIKE ? AND PENUM ${regex} ? LIMIT 1`,
      [prefix, prefix, `${prefix}%`, `^${prefix}[0-9]+$`],
    );
    if (collision) throw this.seriesInUse();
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
    const [customer] = await readHistory<{ active: number | boolean; restrictedToPos: number | boolean }>(
      `SELECT CLIBAJA='1900-12-31' AS active, CLISOLOPOS=2 AS "restrictedToPos" FROM FCLI WHERE CLISEQ=?`,
      [id],
    );
    return !!customer && !customer.restrictedToPos && (client?.blocked === false || Boolean(customer.active));
  }
  async authorizationCosts(productIds: number[]): Promise<ReadonlyMap<number, OrderAuthorizationCost>> {
    if (!productIds.length) return new Map();
    type CostRow = { id: number; currency: number; pesoCost: number | string | null; dollarCost: number | string | null };
    // Derivada: consulta en lote de las mismas listas de costo que usa Captura.
    const [rows, catalog] = await Promise.all([
      readHistory<CostRow>(
        `SELECT ISEQ AS id, IMONEDA1 AS currency, ILISTA5 AS "pesoCost", ILISTA6 AS "dollarCost"
         FROM FINV WHERE ISEQ IN (${productIds.map(() => '?').join(',')})`,
        productIds,
      ),
      catalogProductsById(productIds),
    ]);
    const legacy = new Map(rows.map(source => {
      const row = historyNumbers(source, ['id', 'currency']);
      return [row.id, row];
    }));
    const costs = new Map<number, OrderAuthorizationCost>();
    for (const id of productIds) {
      const reference = catalog.get(id);
      if (reference?.deleted || reference?.document.isActive === false) continue;
      const base = legacy.get(id);
      const prices = reference && (reference.revision > 0 || !base) ? reference.document.prices : undefined;
      const currency = prices?.sale[0]?.currencyId ?? base?.currency;
      if (currency !== 1 && currency !== 2) continue;
      const value = currency === 1 ? (prices ? prices.costs.last : base?.pesoCost)
        : (prices ? prices.costs.previous : base?.dollarCost);
      const cost = Number(value);
      if (value != null && Number.isFinite(cost) && cost >= 0) costs.set(id, { cost, costCurrencyId: currency });
    }
    return costs;
  }
  async customerById(id: number) {
    const record = await clientCatalogRecord(id);
    if (record) return this.customer(record.document.code);
    const rows = await readHistory<{ code: string }>('SELECT TRIM(CLICOD) AS code FROM FCLI WHERE CLISEQ=? LIMIT 1', [id]);
    if (!rows[0]) throw new NotFoundError('Cliente');
    return this.customer(rows[0].code);
  }
  async productCodeById(id: number) {
    const product = (await catalogProductsById([id])).get(id);
    if (product?.deleted || product?.document.isActive === false) throw new NotFoundError('Producto');
    if (product) return product.document.code;
    const rows = await readHistory<{ code: string }>('SELECT TRIM(ICOD) AS code FROM FINV WHERE ISEQ=? LIMIT 1', [id]);
    if (!rows[0]) throw new NotFoundError('Producto');
    return rows[0].code;
  }
  async hasInvoices(number: string) {
    const rows = await readHistory('SELECT DSEQ FROM FDOC WHERE DREFER=? AND DEST=0 LIMIT 1', [number]);
    return rows.length > 0;
  }
}
