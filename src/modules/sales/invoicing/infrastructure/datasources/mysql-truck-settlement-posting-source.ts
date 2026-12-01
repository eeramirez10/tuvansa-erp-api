import type { RowDataPacket } from 'mysql2/promise';
import { legacyMysqlPool } from '../../../../../shared/infrastructure/database/legacy-mysql-pool.js';
import type { TruckPostingSource, TruckReturnMovement } from '../../domain/truck-settlement-posting.js';

type OriginRow = RowDataPacket & { number: string; warehouse: string; driver: string; helper: string; secondHelper: string };
type TypeRow = RowDataPacket & { code: TruckReturnMovement; company: number; module: number; effect: number };

export async function readTruckSettlementPostingSource(invoiceId: number): Promise<TruckPostingSource | null> {
  // Derived read of the fields used in EFACT#23/28 and /110–115.
  const [origins] = await legacyMysqlPool.execute<OriginRow[]>(
    `SELECT DNUM AS number, TRIM(DALMACEN) AS warehouse,
            TRIM(SUBSTRING(DPAR1,2,9)) AS driver, TRIM(SUBSTRING(DPAR2,2,9)) AS helper,
            TRIM(SUBSTRING(DPAR3,2,9)) AS secondHelper
       FROM FDOC WHERE DSEQ=? AND DMULTICIA=1 LIMIT 1`, [invoiceId],
  );
  const origin = origins[0];
  if (!origin) return null;
  const { number, warehouse } = origin;
  const [[[payees]], [warehouses], [types], [existing]] = await Promise.all([
    legacyMysqlPool.execute<Array<RowDataPacket & { driver: number; helper: number; secondHelper: number }>>(
      `SELECT EXISTS (SELECT 1 FROM FPRV WHERE PRVCOD=? AND TRIM(PRVCOD)<>'') AS driver,
              EXISTS (SELECT 1 FROM FPRV WHERE PRVCOD=? AND TRIM(PRVCOD)<>'') AS helper,
              EXISTS (SELECT 1 FROM FPRV WHERE PRVCOD=? AND TRIM(PRVCOD)<>'') AS secondHelper`,
      [origin.driver, origin.helper, origin.secondHelper],
    ),
    legacyMysqlPool.execute<Array<RowDataPacket & { code: string }>>(
      `SELECT DISTINCT TRIM(CATALM) AS code FROM FALMCAT
        WHERE CATMULTICIA=1 AND CATTIPO='' AND CATALM IN (?,?)`, [warehouse, warehouse + 'A'],
    ),
    // MBASE/30 calls MSQL/261 with PSEARCH=false, so it looks up the code across companies.
    legacyMysqlPool.execute<TypeRow[]>(
      `SELECT TICLA AS code,TIMULTICIA AS company,TIMODULO AS module,TIAFCXC AS effect
         FROM FTIPMV WHERE TICLA IN ('CA','CB','CC') ORDER BY TISEQ`,
    ),
    legacyMysqlPool.execute<Array<RowDataPacket & { number: string }>>(
      `SELECT DNUM AS number FROM FDOC WHERE DMULTICIA=1 AND DNUM IN (?,?,?)`,
      [number + 'A', number + 'B', number + 'C'],
    ),
  ]);
  const movements: TruckPostingSource['movements'] = { CA: [], CB: [], CC: [] };
  for (const { code, company, module, effect } of types) movements[code]?.push({ company, module, effect });
  return {
    number, warehouse, movements,
    payees: {
      driver: { code: origin.driver ?? '', exists: payees?.driver === 1 },
      helper: { code: origin.helper ?? '', exists: payees?.helper === 1 },
      secondHelper: { code: origin.secondHelper ?? '', exists: payees?.secondHelper === 1 },
    },
    warehouses: warehouses.map((row) => row.code), existingDocuments: existing.map((document) => document.number),
  };
}
