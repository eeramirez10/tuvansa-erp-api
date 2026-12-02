import type { RowDataPacket } from 'mysql2/promise';
import { queryEffectiveCompany } from '../../../../general-data/company/infrastructure/datasources/effective-company-query.js';
import { effectiveFalmcatOptions } from '../../../../general-data/catalogs/infrastructure/datasources/effective-falmcat-options.js';
import { readHistory, usePostgresHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import type { ProductOtherDataCatalogSource } from '../../domain/datasources/product-other-data-source.js';
import { productOtherDataFields, type ProductOtherDataValue } from '../../domain/entities/product-other-data.js';
import type { ProductOtherDataCatalog } from '../../domain/repositories/product-other-data-repository.js';
import { catalogProductsById, isNewCatalogProduct } from './product-catalog-references.js';

const fields = {
  volume: 'IVOLUMEN', weight: 'IPESO', unitsPerBox: 'ICANTCAJA', packaging: 'IEMPAQUE',
  length: 'ILARGO', width: 'IANCHO', height: 'IALTO', location: 'ILOCALIZ',
  ediPackaging: 'IEDIEMP', ediQuantity: 'IEDIEMPC', density: 'IDENSIDAD', weightPerMeter: 'IPESOMTRO',
  composition: 'ICOMPOS', warehouse: 'IBODEGA', changedAt: 'IFECHACAMBIO', salePricesChangedAt: 'IFECHACAMBIOPR',
  virtualStore: 'ITVP', nextReception: 'IPROXRECEP', inactiveForPurchases: 'IINACTIVO', controlsPieces: 'ICONTROLPZAS',
  inTransit: 'ITRANSITO', initialPhysical: 'IFISICOINICIAL', notShipped: 'IPERDIDAVTA', firstPosSaleAt: 'IPRIMERVTAPOS',
  physicalCount: 'INVFIS', changedBy: 'IUSEQ', pointWeight: 'IPESOSPARAPUNTO', rowCode: 'IRENGLON',
  rootCode: 'IRAIZ', colorCode: 'ICOLOR', externalColor: 'ICOLOREXT',
  discountGroup: 'IDESCGRUPO',
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`list${i + 4}`, `ILISTA${i + 4}`])),
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`currency${i + 4}`, `IMONEDA${i + 4}`])),
  percentage4: 'IPORC1', percentage5: 'IPORC2', percentage6: 'IPORC3',
  commissionPercentage: 'IPORCOMISION', iepsPercentage: 'IPORCIEPES', fixedIeps: 'IFIJOIEPS',
  offerFrom: 'IOFERDESDE', offerUntil: 'IOFERHASTA', offerDiscount: 'IDESCTOPOS', minimumUntil: 'IMINIMOHASTA',
  walletPercentage: 'IDESCTOMON', taxRateType: 'IPORCIVA', vatWithholdingType: 'IRETIVA',
  noInventoryLayer: 'INOCAPAS', customsEntry: 'IPEDIMENTO', importDate: 'IFECHAIMPORT', customsOffice: 'IADUANA',
  tariff: 'IARANCEL', tariffPercentage: 'IPORCARANC', lotPointer: 'IPOINTERLOTE',
  lotSize: 'ILOTE', productionTime: 'ITIEMPO', productionTimeType: 'ITIPOTIEMPO', productionCapacity: 'INUMMAQ',
  assemblyDate: 'IFECHAENSAMBLE', assemblyEnabled: 'IENSABLES', secondCode: 'ISEGUNDAS', thirdCode: 'ITERCERAS',
  decreaseMinimumWithOrders: 'IREBAJAMINIMO', nonproductiveTime: 'INOPRODUCTIVO',
  baseCurrency: 'IMONEDA', purchaseVolume: 'IVOLUMEN2', purchaseUnitsPerBox: 'ICANTCAJA2', purchaseLocation: 'ILUGAR',
  supplierCode: 'IPRV', royalty: 'IROYALTY', supplierProductCode: 'ICODPRV', alternateUnit: 'IUM2',
  alternateUnitFactor: 'IUM2FACTOR', alternateUnitPrice: 'IUM2PRECIO', unit: 'IUM',
  seasonEndsAt: 'IFINTEMPORADA', minimumPurchase: 'ICOMPRAMINIMA', temporaryCurve: 'ICURVATMP',
  deliveryWeeksFactor: 'IFACTORSEMTDAS', warehouseWeeksFactor: 'IFACTORSEMBODEGA', prepack: 'IPREPACK',
  purchaseStatus: 'ISTATUSOTB', distributeOwnDc: 'ISOLOCD',
  planPrice1: 'IPLANLISTA1', planPrice2: 'IPLANLISTA2', planPrice3: 'IPLANLISTA3', planPrice11: 'IPLANLISTA11',
  ...Object.fromEntries(Array.from({ length: 18 }, (_, i) => [`misc${i + 1}`, `IVARIOS${i + 1}`])),
  temp: 'ITEMP',
} satisfies Record<string, string>;

// Aliases and identifiers above are fixed, so only product IDs come from a request.
const productOtherDataProjection = Object.entries(fields).map(([key, column]) => `${column} AS "${key}"`).join(', ');
const miscLabelColumns = Array.from({ length: 17 }, (_, i) => `CIAVAR${i + 1}`);

type ProductRow = RowDataPacket & { id: number; code: string; description: string } & Record<string, ProductOtherDataValue>;

const tariffPercentage = (description: string) => {
  const amount = /\*\s*([+-]?\d+(?:[.,]\d+)?)\s*%/.exec(description)?.[1];
  return amount === undefined ? null : Number(amount.replace(',', '.'));
};

// Derivada de los campos de EINV2#1. OMNIS abre la ventana con FINV en memoria.
export class LegacyMysqlProductOtherDataSource implements ProductOtherDataCatalogSource {
  async get(productId: number): Promise<ProductOtherDataCatalog | null> {
    const reference = (await catalogProductsById([productId])).get(productId);
    if (reference?.deleted) return null;
    const product = reference?.document;
    const products = isNewCatalogProduct(productId) ? [] : await readHistory<ProductRow>(
      `SELECT ISEQ AS id, ICOD AS code, IDESCR AS description, ${productOtherDataProjection}
       FROM finv WHERE ISEQ = ? LIMIT 1`, [productId],
    );
    const row = products[0];
    if (!row && !product) return null;

    const [[companies], tariffs] = await Promise.all([
      queryEffectiveCompany<RowDataPacket[]>(
        `SELECT SUBSTRING(CIACOMPORTA,56,1) AS "derivesList6", ${miscLabelColumns.map(column => column + ' AS "' + column + '"').join(', ')}
         FROM {{FCIA}} WHERE CIASEQ = 1 LIMIT 1`, [], true,
      ),
      effectiveFalmcatOptions('tariffs', 1),
    ]);
    const company = companies[0];
    const values = Object.fromEntries(Object.keys(fields).map((key) => {
      const value = row?.[key] ?? null;
      const kind = productOtherDataFields[key]?.kind;
      return [key, kind === 'boolean' ? Boolean(value && Number(value))
        : kind === 'number' && value !== null && usePostgresHistory() ? Number(value) : value];
    }));
    return {
      product: { id: productId, code: product?.code ?? row!.code.trim(), description: product?.description ?? row!.description.trim() },
      values: product ? {
        ...values, unit: product.classification.unit.code, location: product.warehouse.location,
        list4: product.prices.costs.average, list5: product.prices.costs.last,
        list6: product.prices.costs.previous, currency6: product.prices.costs.currencyId,
        ...(!row ? { alternateUnit: product.classification.unit.code, alternateUnitFactor: 1, unitsPerBox: 1,
          taxRateType: 0, vatWithholdingType: 0, noInventoryLayer: false, ediPackaging: 'BX', warehouse: 1 } : {}),
      } : values,
      tariffs: tariffs.map(({ code, description }) => ({
        code: code.trim(), description: description.trim(), percentage: tariffPercentage(description),
      })),
      miscLabels: miscLabelColumns.map((column) => String(company?.[column] ?? '').trim()),
      derivesList6: company?.derivesList6 === '1',
    };
  }
}
