import { env } from '../../../../../config/env.js';
import { ConflictError } from '../../../../../shared/domain/errors/conflict-error.js';
import { readHistory, usePostgresHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import { documentSeries } from '../../../../general-data/movement-types/domain/document-series.js';
import { readOmnisSeries, validateOmnisSeries } from '../../../../general-data/movement-types/infrastructure/datasources/mysql-omnis-series.js';
import { postgresMovementTypes } from '../../../../general-data/movement-types/infrastructure/datasources/postgres-movement-types.js';

export async function findWebTestMovement(module: 3 | 4, code?: string) {
  if (!env.MEXICO_WEB_SALES_TEST_FLOW || !code || !/^[A-Z]{1,2}$/.test(code)) return undefined;
  const overlays = await postgresMovementTypes.all({ company: 1, modules: [module], codes: [code] });
  return overlays.find(row => !row.legacy && row.company === 1);
}

export async function resolveSalesDocumentSeries(
  kind: 'remission' | 'invoice', code: string, width: number | null, counter: number | null, webTest = false,
) {
  if (!/^[A-Z]{1,2}$/.test(code) || width === null || counter === null) {
    throw new ConflictError('El tipo de movimiento requiere una clave de una o dos letras y un formato de folio válido.', 'BILLING_SERIES_INVALID');
  }
  const [confirmedCode, confirmedNumber] = kind === 'remission'
    ? [env.MEXICO_WEB_SALES_REMISSION_OMNIS_SERIES, env.MEXICO_WEB_SALES_REMISSION_OMNIS_LAST_NUMBER]
    : [env.MEXICO_WEB_SALES_INVOICE_OMNIS_SERIES, env.MEXICO_WEB_SALES_INVOICE_OMNIS_LAST_NUMBER];
  const overlays = await postgresMovementTypes.all({ codes: [code] });
  const sharedWeb = overlays.some(row => !row.legacy && (row.company !== 1 || row.module !== 4));
  if (sharedWeb) throw new ConflictError('La clave de folio está en uso en otro módulo de la web.', 'BILLING_SERIES_SHARED');
  if (webTest && !overlays.some(row => !row.legacy && row.company === 1 && row.module === 4)) {
    throw new ConflictError('La prueba requiere un tipo de facturación creado en el catálogo web.', 'BILLING_TEST_TYPE_REQUIRED');
  }

  if (!webTest && code === confirmedCode) {
    const native = await readOmnisSeries('billing', code);
    const last = validateOmnisSeries('billing', native, confirmedNumber);
    const effectiveWidth = Number(width) || native?.width || 0;
    return { ...documentSeries(code, effectiveWidth, Math.max(Number(counter), last)), nativeFolio: true } as const;
  }

  // Derivada. Una clave de pruebas debe estar libre tanto en el catálogo nativo como en los documentos emitidos.
  const regex = usePostgresHistory() ? '~' : 'REGEXP';
  const nativeOrder = webTest ? ` UNION ALL SELECT 1 FROM FPENC WHERE PENUM LIKE ? AND PENUM ${regex} ?` : '';
  const prefix = code + '%';
  const pattern = '^' + code + '[0-9]+$';
  const [used] = await readHistory(
    `SELECT 1 FROM FTIPMV WHERE UPPER(TRIM(TICLA))=?
     UNION ALL SELECT 1 FROM FDOC WHERE DNUM LIKE ? AND DNUM ${regex} ?${nativeOrder} LIMIT 1`,
    [code, prefix, pattern, ...(webTest ? [prefix, pattern] : [])],
  );
  if (used) throw new ConflictError('La serie existe en OMNIS. Confirma su último consecutivo y el cierre de la emisión nativa.',
    'BILLING_OMNIS_SERIES_UNCONFIRMED');
  return { ...documentSeries(code, Number(width), Number(counter)), nativeFolio: true } as const;
}
