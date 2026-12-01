import type { RowDataPacket } from 'mysql2/promise';
import { legacyMysqlPool } from '../../../../../shared/infrastructure/database/legacy-mysql-pool.js';

export async function resolveTruckReturnProducts(identifiers: string[]): Promise<ReadonlyMap<string, string>> {
  if (!identifiers.length) return new Map();
  const params = identifiers.map(() => '?').join(',');
  // Derivada de las búsquedas ICOD, IEAN y SKUSKU de EFACT#23/407.
  const [rows] = await legacyMysqlPool.execute<Array<RowDataPacket & { identifier: string; code: string }>>(
    `SELECT TRIM(ICOD) AS identifier, TRIM(ICOD) AS code, 1 AS precedence, ISEQ AS productId
       FROM FINV WHERE ICOD IN (${params})
     UNION ALL
     SELECT TRIM(IEAN), TRIM(ICOD), 2, ISEQ FROM FINV WHERE IEAN IN (${params})
     UNION ALL
     SELECT TRIM(SUBSTRING(s.SKUSKU,2)), TRIM(p.ICOD), 3, p.ISEQ
       FROM FSKUS s JOIN FINV p ON p.ISEQ=s.ISEQ WHERE s.SKUSKU IN (${params})
     ORDER BY precedence, productId`,
    [...identifiers, ...identifiers, ...identifiers.map((identifier) => `=${identifier}`)],
  );
  const resolved = new Map<string, string>();
  for (const { identifier, code } of rows) {
    const key = identifier.toUpperCase();
    if (!resolved.has(key)) resolved.set(key, code);
  }
  return resolved;
}
