import { queryEffectiveCompanyMovement } from '../../../../general-data/company/infrastructure/datasources/effective-company-query.js';
import type { RowDataPacket } from 'mysql2/promise';
import { env } from '../../../../../config/env.js';
import type { SalesTicketConversionSettings } from '../../domain/datasources/sales-ticket-conversion-data-source.js';
import { findWebTestMovement, resolveSalesDocumentSeries } from './mysql-sales-document-series.js';

export async function mexicoSalesTicketConversionSettings(code = 'FA'): Promise<SalesTicketConversionSettings | null> {
  // Derivada de MFACT/86 y /322. La remisión web estándar usa IVA de 16% y un cargo en pesos.
  const testRemission = Boolean(await findWebTestMovement(4, code));
  const catalogSeries = testRemission || env.MEXICO_WEB_BILLING_CATALOG_SERIES;
  const [rows] = await queryEffectiveCompanyMovement<Array<RowDataPacket & SalesTicketConversionSettings & {
    targetCode: string; folioWidth: number | null; folioCounter: number | null;
  }>>(
    `SELECT c.CIAFI AS "fiscalStart",c.CIAFF AS "fiscalEnd",
      TRIM(fe.TICLA) AS "targetCode", fe.TICEROS AS "folioWidth", fe.TINUM AS "folioCounter"
     FROM {{FCIA!}} c
       JOIN {{FTIPMV}} fa ON fa.TIMULTICIA=c.CIASEQ AND fa.TIMODULO=4 AND TRIM(fa.TICLA)=?
       JOIN {{FTIPMV}} fe ON fe.TIMULTICIA=c.CIASEQ AND fe.TIMODULO=4 AND TRIM(fe.TICLA)=TRIM(fa.TICONVERTIR)
     WHERE c.CIASEQ=1 AND c.CIAALIAS='TUVANSA' AND fa.TIFISCAL=0 AND fe.TIFISCAL=1
       AND ${catalogSeries ? "TRIM(fe.TICLA)<>''" : "TRIM(fe.TICLA)='FE'"}
       AND fa.TIAFINV=-1 AND fe.TIAFINV=fa.TIAFINV
       AND fa.TIAFCXC=1 AND fe.TIAFCXC=fa.TIAFCXC
       AND fa.TIAFVTS=1 AND fe.TIAFVTS=fa.TIAFVTS AND fa.TIIVA0=16 AND fe.TIIVA0=fa.TIIVA0
     LIMIT 2`, [code], { company: 1, modules: [4], ...(catalogSeries ? {} : { codes: [code, 'FE'] }) }, true,
  );
  const row = rows[0];
  if (rows.length !== 1 || !row) return null;
  const { fiscalStart, fiscalEnd, targetCode, folioWidth, folioCounter } = row;
  return {
    fiscalStart, fiscalEnd,
    ...(catalogSeries ? { series: await resolveSalesDocumentSeries('invoice', targetCode, folioWidth, folioCounter, testRemission) } : {}),
  };
}
