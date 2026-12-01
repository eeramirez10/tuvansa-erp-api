import { documentSeries, type DocumentSeries } from '../../general-data/movement-types/domain/document-series.js';
import {
  readOmnisSeries, validateOmnisSeries, type OmnisSeriesKind,
} from '../../general-data/movement-types/infrastructure/datasources/mysql-omnis-series.js';

export async function continueOmnisPurchaseSeries(kind: Exclude<OmnisSeriesKind, 'sales'>,
  movement: { code: string; width: number; counter: number }, confirmed: number | undefined): Promise<DocumentSeries> {
  const { code, width, counter } = movement;
  const series = documentSeries(code, width, counter);
  const last = validateOmnisSeries(kind, await readOmnisSeries(kind, code), confirmed);
  return { ...series, lastNumber: Math.max(counter, last), nativeFolio: true };
}
