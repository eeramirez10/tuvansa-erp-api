import { mexicoPilotSeriesEnv } from '../config/mexico-pilot-series-env.js';
import { readDocumentBranch } from '../modules/companies/infrastructure/datasources/mysql-document-branch.js';
import { LegacyMysqlOrderReferenceDataSource } from '../modules/sales/orders/infrastructure/datasources/legacy-mysql-order-reference-data-source.js';
import {
  assertOmnisSeriesCode, readDefaultOmnisPurchaseOrderCode, readOmnisSeries, validateOmnisSeries,
  type OmnisSeriesKind,
} from '../modules/general-data/movement-types/infrastructure/datasources/mysql-omnis-series.js';
import { ConflictError } from '../shared/domain/errors/conflict-error.js';
import { legacyMysqlPool } from '../shared/infrastructure/database/legacy-mysql-pool.js';
import { closePostgresPool } from '../shared/infrastructure/database/postgres-pool.js';

interface PilotSeries {
  kind: OmnisSeriesKind;
  label: string;
  code: string;
  configured: string;
  confirmed: number | undefined;
}

async function checkIndependentSales(prefix: string) {
  const issues: string[] = [];
  let width: number | null = null;
  try {
    const series = await new LegacyMysqlOrderReferenceDataSource().orderNumberSeries(1);
    width = prefix.length + series.digits;
  } catch (error) {
    if (!(error instanceof ConflictError)) throw error;
    issues.push(error.message);
  }
  return {
    módulo: 'Ventas web', clave: prefix, ancho: width, TINUM: null, 'Mayor folio histórico': null,
    'Mayor consecutivo OMNIS': null, 'Clave confirmada': prefix, 'Consecutivo confirmado': null,
    estado: issues.length ? 'PENDIENTE' : 'OK', issues,
  };
}

async function checkSeries({ kind, label, code, configured, confirmed }: PilotSeries, webSalesCode: string) {
  const native = await readOmnisSeries(kind, code);
  const issues: string[] = [];
  if (!configured || confirmed === undefined) issues.push('Falta la clave o el último consecutivo confirmado por Operación.');
  if (kind === 'sales' && webSalesCode) issues.push('Deja vacía MEXICO_WEB_SALES_SERIES para continuar la serie de OMNIS.');
  try {
    if (kind !== 'order' && configured) assertOmnisSeriesCode(kind, code, configured);
    validateOmnisSeries(kind, native, confirmed ?? native?.lastNumber ?? undefined);
  } catch (error) {
    if (!(error instanceof ConflictError)) throw error;
    issues.push(error.message);
  }
  return {
    módulo: label,
    clave: native?.code ?? (code || null),
    ancho: native?.width ?? null,
    TINUM: native?.counter ?? null,
    'Mayor folio histórico': native?.historicalFolio ?? null,
    'Mayor consecutivo OMNIS': native?.lastNumber ?? null,
    'Clave confirmada': configured || null,
    'Consecutivo confirmado': confirmed ?? null,
    estado: issues.length ? 'PENDIENTE' : 'OK',
    issues,
  };
}

try {
  const config = mexicoPilotSeriesEnv.parse(process.env);
  const orderCode = config.MEXICO_WEB_PURCHASE_ORDER_OMNIS_SERIES;
  const [branch, defaultOrderCode] = await Promise.all([
    readDocumentBranch(1),
    orderCode || readDefaultOmnisPurchaseOrderCode(),
  ]);
  const series: PilotSeries[] = [
    {
      kind: 'sales', label: 'Ventas', code: branch.orderType.toUpperCase(),
      configured: config.MEXICO_WEB_SALES_OMNIS_SERIES, confirmed: config.MEXICO_WEB_SALES_OMNIS_LAST_NUMBER,
    },
    {
      kind: 'order', label: 'Órdenes de compra', code: defaultOrderCode,
      configured: orderCode, confirmed: config.MEXICO_WEB_PURCHASE_ORDER_OMNIS_LAST_NUMBER,
    },
    {
      kind: 'reception', label: 'Recepciones', code: branch.receptionType.toUpperCase(),
      configured: config.MEXICO_WEB_PURCHASE_RECEPTION_OMNIS_SERIES,
      confirmed: config.MEXICO_WEB_PURCHASE_RECEPTION_OMNIS_LAST_NUMBER,
    },
  ];
  const results = await Promise.all(series.map(item => item.kind === 'sales' && config.MEXICO_WEB_SALES_FOLIO_PREFIX
    ? checkIndependentSales(config.MEXICO_WEB_SALES_FOLIO_PREFIX)
    : checkSeries(item, config.MEXICO_WEB_SALES_SERIES)));
  console.table(results.map(({ issues: _issues, ...row }) => row));
  for (const row of results) {
    for (const issue of row.issues) console.log(`- ${row.módulo}: ${issue}`);
  }
  if (results.some(row => row.estado === 'PENDIENTE')) {
    console.log('Corte PENDIENTE.');
    process.exitCode = 1;
  } else {
    console.log('Series verificadas. Operación debe confirmar el cierre de emisión de las series que continúan OMNIS.');
  }
} catch (error) {
  console.error('Corte PENDIENTE. Falló la comprobación de OMNIS.', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await Promise.all([legacyMysqlPool.end(), closePostgresPool()]);
}
