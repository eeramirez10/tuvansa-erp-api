import type { RowDataPacket } from 'mysql2/promise';
import { ConflictError } from '../../../shared/domain/errors/conflict-error.js';
import { legacyMysqlPool } from '../../../shared/infrastructure/database/legacy-mysql-pool.js';
import { documentSeries, type DocumentSeries } from '../../general-data/movement-types/domain/document-series.js';

const catalog = {
  order: { module: 6, table: 'FPENC', folio: 'PENUM' },
  reception: { module: 7, table: 'FDOC', folio: 'DNUM' },
} as const;

export async function continueOmnisPurchaseSeries(kind: keyof typeof catalog,
  movement: { code: string; width: number; counter: number }, confirmed: number | undefined): Promise<DocumentSeries> {
  const { code, width, counter } = movement;
  const { module, table, folio } = catalog[kind];
  const series = documentSeries(code, width, counter);
  const otherBranch = kind === 'reception'
    ? ` OR EXISTS(SELECT 1 FROM FALMCAT WHERE CATTIPO='CIA' AND CATKEY<>'CIA1' AND UPPER(TRIM(CATMCIATMR))=?)`
    : '';
  // Derivada. Todos los anchos comparten el mismo consecutivo por prefijo en el historial.
  const [[native]] = await legacyMysqlPool.execute<(RowDataPacket & {
    counter: number | null; latest: string | number | null; shared: number;
  })[]>(
    `SELECT mt.TINUM AS counter,
       (SELECT MAX(CAST(SUBSTRING(${folio},?) AS UNSIGNED)) FROM ${table} WHERE ${folio} LIKE ? AND ${folio} REGEXP ?) AS latest,
       (EXISTS(SELECT 1 FROM FTIPMV other WHERE other.TISEQ<>mt.TISEQ AND UPPER(TRIM(other.TICLA)) REGEXP ?)${otherBranch}) AS shared
     FROM FTIPMV mt WHERE mt.TIMULTICIA=1 AND mt.TIMODULO=? AND mt.TICLA=?
     ORDER BY mt.TISEQ LIMIT 1`,
    [code.length + 1, `${code}%`, `^${code}[0-9]+$`, `^${code}[0-9]*$`, ...(kind === 'reception' ? [code] : []), module, code],
  );
  if (native?.shared) throw new ConflictError('La serie de compras está asignada a otro tipo o multicía en OMNIS.', 'PURCHASE_OMNIS_SERIES_SHARED');
  if (native?.counter == null) throw new ConflictError('Falta el tipo nativo de compras para México en OMNIS.', 'PURCHASE_OMNIS_SERIES_MISSING');
  const last = Math.max(Number(native.counter), Number(native.latest ?? 0));
  if (last !== confirmed) {
    throw new ConflictError('El consecutivo de OMNIS difiere del último folio confirmado para Compras web.', 'PURCHASE_OMNIS_SERIES_MOVED');
  }
  return { ...series, lastNumber: Math.max(counter, last), nativeFolio: true };
}
