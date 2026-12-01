import { queryEffectiveCompanyMovement } from '../../../../general-data/company/infrastructure/datasources/effective-company-query.js';
import type { RowDataPacket } from 'mysql2/promise';
import type { SalesTicketConversionSettings } from '../../domain/datasources/sales-ticket-conversion-data-source.js';

export async function mexicoSalesTicketConversionSettings(code = 'FA'): Promise<SalesTicketConversionSettings | null> {
  // Derivada de MFACT/86 y /322. La remisión web estándar usa IVA de 16% y un cargo en pesos.
  const [rows] = await queryEffectiveCompanyMovement<Array<RowDataPacket & SalesTicketConversionSettings>>(
    `SELECT c.CIAFI AS "fiscalStart",c.CIAFF AS "fiscalEnd" FROM {{FCIA!}} c
       JOIN {{FTIPMV}} fa ON fa.TIMULTICIA=c.CIASEQ AND fa.TIMODULO=4 AND TRIM(fa.TICLA)=?
       JOIN {{FTIPMV}} fe ON fe.TIMULTICIA=c.CIASEQ AND fe.TIMODULO=4 AND TRIM(fe.TICLA)=TRIM(fa.TICONVERTIR)
     WHERE c.CIASEQ=1 AND c.CIAALIAS='TUVANSA' AND fa.TIFISCAL=0 AND TRIM(fe.TICLA)='FE' AND fe.TIFISCAL=1
       AND fa.TIAFINV=-1 AND fe.TIAFINV=fa.TIAFINV
       AND fa.TIAFCXC=1 AND fe.TIAFCXC=fa.TIAFCXC
       AND fa.TIAFVTS=1 AND fe.TIAFVTS=fa.TIAFVTS AND fa.TIIVA0=16 AND fe.TIIVA0=fa.TIIVA0
     LIMIT 2`, [code], { company: 1, modules: [4], codes: [code, 'FE'] }, true,
  );
  return rows.length === 1 ? rows[0]! : null;
}
