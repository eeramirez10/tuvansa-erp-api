import { readHistory, usePostgresHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import { ConflictError } from '../../../../../shared/domain/errors/conflict-error.js';
import { documentSeries, nextDocumentNumber } from '../../domain/document-series.js';

const catalog = {
  sales: { module: 3, table: 'FPENC', folio: 'PENUM', branchColumn: 'CATMCIATMP' },
  order: { module: 6, table: 'FPENC', folio: 'PENUM', branchColumn: null },
  reception: { module: 7, table: 'FDOC', folio: 'DNUM', branchColumn: 'CATMCIATMR' },
  billing: { module: 4, table: 'FDOC', folio: 'DNUM', branchColumn: null },
} as const;

export type OmnisSeriesKind = keyof typeof catalog;
interface OmnisSeriesRow {
  code: string;
  width: number | null;
  counter: number | null;
  historicalFolio: string | null;
  shared: number;
}

export async function readOmnisSeries(kind: OmnisSeriesKind, code: string) {
  if (!/^[A-Z0-9]{1,2}$/.test(code)) return null;
  const regex = usePostgresHistory() ? '~' : 'REGEXP';
  const suffixType = usePostgresHistory() ? 'numeric' : 'UNSIGNED';
  const suffixStart = usePostgresHistory() ? 'CAST(? AS integer)' : '?';
  const { module, table, folio, branchColumn } = catalog[kind];
  const company = kind === 'sales' ? 'IN (0,1)' : '=1';
  const globalFallback = kind === 'sales'
    ? 'AND NOT (mt.TIMULTICIA=1 AND other.TIMULTICIA=0 AND other.TIMODULO=mt.TIMODULO AND other.TICLA=mt.TICLA)'
    : '';
  const otherBranch = branchColumn
    ? ` OR EXISTS(SELECT 1 FROM FALMCAT WHERE TRIM(CATTIPO)='CIA' AND TRIM(CATKEY)<>'CIA1' AND UPPER(TRIM(${branchColumn}))=?)`
    : '';
  // Derivada. El mayor sufijo numérico incluye todos los anchos usados en OMNIS.
  const [native] = await readHistory<OmnisSeriesRow>(
    `SELECT TRIM(mt.TICLA) AS code, mt.TICEROS AS width, mt.TINUM AS counter,
       (SELECT ${folio} FROM ${table} WHERE ${folio} LIKE ? AND ${folio} ${regex} ?
         ORDER BY CAST(SUBSTRING(${folio},${suffixStart}) AS ${suffixType}) DESC, ${folio} DESC LIMIT 1) AS "historicalFolio",
       (EXISTS(SELECT 1 FROM FTIPMV other WHERE other.TISEQ<>mt.TISEQ
         AND UPPER(TRIM(other.TICLA)) ${regex} ? ${globalFallback})${otherBranch}) AS shared
     FROM FTIPMV mt WHERE mt.TIMULTICIA ${company} AND mt.TIMODULO=? AND UPPER(TRIM(mt.TICLA))=?
     ORDER BY mt.TIMULTICIA DESC,mt.TISEQ LIMIT 1`,
    [`${code}%`, `^${code}[0-9]+$`, code.length + 1, `^${code}[0-9]*$`, ...(branchColumn ? [code] : []), module, code],
  );
  if (!native) return null;
  const counter = native.counter === null ? null : Number(native.counter);
  const historicalFolio = native.historicalFolio?.trim() ?? null;
  const width = native.width === null ? null : Number(native.width);
  return {
    code: native.code,
    width: kind === 'billing' && width === 0 && historicalFolio ? historicalFolio.length : width,
    counter,
    historicalFolio,
    shared: Boolean(native.shared),
    lastNumber: counter === null ? null : Math.max(counter, Number(historicalFolio?.slice(code.length) ?? 0)),
  };
}

export async function readDefaultOmnisPurchaseOrderCode() {
  const regex = usePostgresHistory() ? '~' : 'REGEXP';
  const [movement] = await readHistory<{ code: string }>(
    `SELECT TRIM(TICLA) AS code FROM FTIPMV WHERE TIMULTICIA=1 AND TIMODULO=6 AND TRIM(TICLA) ${regex} '^[A-Z]{1,2}$'
     ORDER BY TICLA='O' DESC,TICLA,TISEQ LIMIT 1`,
  );
  return movement?.code ?? '';
}

export function assertOmnisSeriesCode(kind: 'sales' | 'reception', actual: string, confirmed: string) {
  if (actual.toUpperCase() === confirmed) return;
  if (kind === 'sales') {
    throw new ConflictError('La serie de Ventas web ya no coincide con el tipo de pedido de OMNIS México.', 'ORDER_OMNIS_SERIES_CHANGED');
  }
  throw new ConflictError('La serie confirmada no coincide con el tipo de recepción de OMNIS México.', 'PURCHASE_OMNIS_SERIES_CHANGED');
}

export function validateOmnisSeries(kind: OmnisSeriesKind, native: Awaited<ReturnType<typeof readOmnisSeries>>,
  confirmed: number | undefined) {
  const prefix = kind === 'sales' ? 'ORDER' : kind === 'billing' ? 'BILLING' : 'PURCHASE';
  if (native?.shared) {
    throw new ConflictError('La serie está asignada a otro tipo o multicía en OMNIS.', `${prefix}_OMNIS_SERIES_SHARED`);
  }
  if (!native || native.counter === null || native.lastNumber === null || native.width === null) {
    const code = kind === 'sales' ? 'ORDER_OMNIS_SERIES_MOVED' : `${prefix}_OMNIS_SERIES_MISSING`;
    throw new ConflictError('Falta el tipo nativo o su configuración de folios para México en OMNIS.', code);
  }
  const series = documentSeries(native.code, native.width, native.counter);
  if (native.lastNumber !== confirmed) {
    if (kind === 'sales' && confirmed !== undefined) {
      const folio = (number: number) => native.code + String(number).padStart(series.digits, '0');
      throw new ConflictError(
        `OMNIS registra el folio ${folio(native.lastNumber)} en Pedidos. El último folio confirmado para la web es ${folio(confirmed)}.`,
        'ORDER_OMNIS_SERIES_MOVED',
      );
    }
    throw new ConflictError('El consecutivo de OMNIS difiere del último folio confirmado.', `${prefix}_OMNIS_SERIES_MOVED`);
  }
  nextDocumentNumber(series, native.lastNumber);
  return native.lastNumber;
}
