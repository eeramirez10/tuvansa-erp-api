import { ConflictError } from '../../../../shared/domain/errors/conflict-error.js';

export interface DocumentSeries {
  code: string;
  digits: number;
  lastNumber: number;
  nativeFolio?: true;
}

export const movementCodePattern = /^[A-Z0-9]{1,2}$/;

export function documentSeries(code: string, width: number, counter: number, useMinimumWidth = false): DocumentSeries {
  const digits = (useMinimumWidth ? Math.max(6, width) : width) - code.length;
  if (!movementCodePattern.test(code) || !Number.isInteger(digits) || digits < 1 || digits > 15 - code.length ||
      !Number.isSafeInteger(counter) || counter < 0) {
    throw new ConflictError('El tipo de movimiento tiene una serie de folios inválida.', 'DOCUMENT_SERIES_INVALID');
  }
  return { code, digits, lastNumber: counter };
}

export function nextDocumentNumber(series: DocumentSeries, lastIssued: number, prefix = series.code) {
  const next = String(Math.max(series.lastNumber, lastIssued) + 1);
  if (next.length > series.digits || prefix.length + series.digits > 15) {
    throw new ConflictError('Se agotó el consecutivo del tipo de movimiento.', 'DOCUMENT_SERIES_EXHAUSTED');
  }
  return prefix + next.padStart(series.digits, '0');
}
