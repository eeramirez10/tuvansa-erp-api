import type { RowDataPacket } from 'mysql2/promise';
import { legacyMysqlPool } from '../../../../../shared/infrastructure/database/legacy-mysql-pool.js';
import {
  roundTruckPesos, type TruckSettlementLine, type TruckSettlementProduct, type TruckSettlementReferences,
} from '../../domain/truck-settlement.js';

type InvoiceLineRow = RowDataPacket & {
  lineId: number; code: string | null; description: string | null;
  branch: number; agent: string | null; quantity: number; price: number;
};

export async function readTruckSettlementLines(invoiceId: number): Promise<TruckSettlementLine[]> {
  // Derived from EFACT#23/28, which loads the lines and sorts by AIAGENTE, AISUCURSAL and ICOD.
  const [rows] = await legacyMysqlPool.execute<InvoiceLineRow[]>(
    `SELECT a.AISEQ AS lineId, TRIM(p.ICOD) AS code, TRIM(p.IDESCR) AS description,
            a.AISUCURSAL AS branch, a.AIAGENTE AS agent, a.AICANTF AS quantity, a.AIPRECIO AS price
       FROM FAXINV a LEFT JOIN FINV p ON p.ISEQ = a.ISEQ
      WHERE a.DSEQ = ? ORDER BY a.AIAGENTE, a.AISUCURSAL, p.ICOD, a.AISEQ`, [invoiceId],
  );
  return rows.map((row) => ({
    lineId: Number(row.lineId), code: row.code ?? '', description: row.description ?? '',
    branch: row.branch, agent: row.agent?.trim() || '0', quantity: row.quantity, price: row.price,
    // EFACT#23/28 assigns each extension to ZGE04 before the list is totaled.
    amount: roundTruckPesos(row.quantity * row.price), returnA: 0, returnB: 0, returnC: 0,
  }));
}

export const mysqlTruckSettlementReferences: TruckSettlementReferences = {
  async returnProducts(codes) {
    if (!codes.length) return new Map();
    const params = codes.map(() => '?').join(',');
    const [rows] = await legacyMysqlPool.execute<Array<RowDataPacket & { code: string; description: string; price: string }>>(
      `SELECT TRIM(ICOD) AS code, TRIM(IDESCR) AS description, ILISTA1 AS price
         FROM FINV WHERE ICOD IN (${params}) ORDER BY ISEQ`, codes,
    );
    const catalog = new Map<string, TruckSettlementProduct>();
    for (const row of rows) {
      if (!catalog.has(row.code.toUpperCase())) {
        catalog.set(row.code.toUpperCase(), { description: row.description ?? '', price: Number(row.price) });
      }
    }
    return new Map(codes.flatMap((code) => {
      const product = catalog.get(code.toUpperCase());
      return product ? [[code, product]] : [];
    }));
  },
  async bonusTiers() {
    // Derived from the agent 00 range and fields read in EFACT#23/104.
    const [rows] = await legacyMysqlPool.execute<Array<RowDataPacket & { threshold: string; bonus: string }>>(
      `SELECT TRIM(SUBSTRING(DESKEY,5)) AS threshold, DES1 AS bonus
         FROM FDESCTOS WHERE DESKEY BETWEEN ? AND ? ORDER BY DESKEY, DESSEQ`, ['100', '100zzz'],
    );
    return rows.filter((row) => /^\d+$/.test(row.threshold))
      .map((row) => ({ threshold: Number(row.threshold), bonus: Math.round(Number(row.bonus)) }));
  },
};
