import { z } from 'zod';

const omnisSeriesCode = z.string().trim().toUpperCase().regex(/^[A-Z]{0,2}$/).default('');
const omnisLastNumber = z.string().trim().regex(/^[0-9]{0,14}$/).default('')
  .transform((value) => value === '' ? undefined : Number(value));

export const mexicoPilotSeriesEnv = z.object({
  MEXICO_WEB_SALES_SERIES: omnisSeriesCode,
  MEXICO_WEB_SALES_FOLIO_PREFIX: omnisSeriesCode,
  MEXICO_WEB_SALES_OMNIS_SERIES: omnisSeriesCode,
  MEXICO_WEB_SALES_OMNIS_LAST_NUMBER: omnisLastNumber,
  MEXICO_WEB_PURCHASE_ORDER_OMNIS_SERIES: omnisSeriesCode,
  MEXICO_WEB_PURCHASE_ORDER_OMNIS_LAST_NUMBER: omnisLastNumber,
  MEXICO_WEB_PURCHASE_RECEPTION_OMNIS_SERIES: omnisSeriesCode,
  MEXICO_WEB_PURCHASE_RECEPTION_OMNIS_LAST_NUMBER: omnisLastNumber,
});
