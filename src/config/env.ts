import 'dotenv/config';
import { z } from 'zod';
import { legacyMysqlEnvSchema } from './legacy-mysql-env.js';
import { mexicoPilotSeriesEnv } from './mexico-pilot-series-env.js';

const productPilots = z.string().default('')
  .transform((value) => value.trim() === '' ? [] : value.split(',').map((id) => id.trim()))
  .pipe(z.array(z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.int().positive())));

const warehouseCodes = z.string().trim().transform((value) => value.split(',').map((code) => code.trim().toUpperCase()))
  .pipe(z.array(z.string().regex(/^[A-Z0-9]{1,10}$/)));

const httpsOrigin = z.url({ protocol: /^https$/ }).refine(value => new URL(value).origin === value);

const purchaseOrderApprovers = z.string().default('[]').transform((value, ctx): unknown => {
  try { return JSON.parse(value); }
  catch {
    ctx.addIssue({ code: 'custom', message: 'Se esperaba una lista JSON de autorizadores de compra.' });
    return z.NEVER;
  }
}).pipe(z.array(z.object({
  userId: z.number().int().positive().max(2147483647),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  levels: z.array(z.enum(['A', 'B', 'C', 'D', 'E', 'F'])),
  supplierChange: z.boolean().default(false),
  supplierChangeAction: z.boolean().default(false),
}).strict().refine(({ levels, supplierChange, supplierChangeAction }) => levels.length > 0 || supplierChange || supplierChangeAction,
  'Cada autorizador debe tener un nivel de firma o permiso para cambiar proveedor.')).refine((approvers) => new Set(approvers.map(({ sha256 }) => sha256)).size === approvers.length,
  'Cada clave de autorización debe corresponder a un solo usuario.'));

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().positive().default(3000),
  API_PREFIX: z.string().startsWith('/').default('/api'),
  CORS_ORIGINS: z
    .string()
    .min(1)
    .default('*')
    .transform((value) =>
      value === '*'
        ? '*'
        : value
            .split(',')
            .map((origin) => origin.trim())
            .filter((origin) => origin !== ''),
    ),
  TRUST_PROXY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  // Optional: without Neon, the API stays available for legacy reads only.
  NEON_DATABASE_URL: z.string().trim().default(''),
  PURCHASE_ORDER_EDIT_COMPANY_ID: z.coerce.number().int().min(1).max(255).default(1),
  PURCHASE_ORDER_APPROVER_KEYS: purchaseOrderApprovers,
  PURCHASE_ORDER_WAREHOUSES: warehouseCodes.optional(),
  WEB_SESSION_ORIGIN: z.string().trim().default('').refine((value) => !value || /^https?:\/\/[^/?#]+$/.test(value)),
  WEB_SESSION_CROSS_ORIGIN_PATH: z.string().trim().default('')
    .refine(value => !value || /^(?:\/[a-zA-Z0-9_-]+)+$/.test(value), 'Indica la ruta pública de la API sin barra final.'),
  ...mexicoPilotSeriesEnv.shape,
  SALES_ORDER_WAREHOUSES: warehouseCodes.refine((codes) => codes.every((code) => code.length <= 6),
    'Los códigos de almacén de pedidos no pueden exceder seis caracteres.').default(['01']),
  ERP_HISTORY_SOURCE: z.enum(['mysql', 'postgres']).default('mysql'),
  QA_MOVEMENT_TYPE_REMOVAL: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
  FACTURANDOLA_SANDBOX_CLIENT_VALIDATION: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
  FACTURA_DIGITAL_ENVIRONMENT: z.enum(['sandbox', 'production']).default('sandbox'),
  FACTURA_DIGITAL_CLIENT_VALIDATION: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
  FACTURA_DIGITAL_SANDBOX_INVOICES: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
  FACTURA_DIGITAL_SANDBOX_PILOT_FOLIO: z.string().trim().toUpperCase().regex(/^(?:FQ[0-9]{1,13})?$/).default(''),
  FACTURA_DIGITAL_SANDBOX_ISSUER_RFC: z.string().trim().toUpperCase().regex(/^(?:[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3})?$/).default(''),
  FACTURA_DIGITAL_SANDBOX_ISSUER_REGIME: z.string().trim().regex(/^(?:\d{3})?$/).default(''),
  FACTURA_DIGITAL_SANDBOX_EXPEDITION_POSTAL_CODE: z.string().trim().regex(/^(?:\d{5})?$/).default(''),
  FACTURA_DIGITAL_SANDBOX_API_KEY: z.string().trim().default(''),
  FACTURA_DIGITAL_PRODUCTION_API_KEY: z.string().trim().default(''),
  FACTURAMA_SANDBOX_INVOICES: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
  FACTURAMA_SANDBOX_USER: z.string().trim().default(''),
  FACTURAMA_SANDBOX_PASSWORD: z.string().default(''),
  FACTURAMA_SANDBOX_PRODUCTION_FOLIO: z.string().trim().toUpperCase().regex(/^(?:FQ[0-9]{1,13})?$/).default(''),
  INVENTORY_MOVEMENTS_SOURCE: z.enum(['mysql', 'postgres']).default('mysql'),
  INVENTORY_CLASSIFICATION_PILOT_PRODUCTS: productPilots,
  INVENTORY_OTHER_DATA_PILOT_PRODUCTS: productPilots,
  INVENTORY_PRODUCT_EDIT_PILOT_PRODUCTS: productPilots,
  ...legacyMysqlEnvSchema.shape,
  LEGACY_PRODUCT_PHOTOS_DIR: z.string().trim().optional(),
}).refine(({ ERP_HISTORY_SOURCE, NEON_DATABASE_URL }) => ERP_HISTORY_SOURCE !== 'postgres' || NEON_DATABASE_URL !== '', {
  path: ['NEON_DATABASE_URL'], message: 'Configura PostgreSQL para consultar el histórico.',
}).refine(({ MEXICO_WEB_SALES_TEST_FLOW, MEXICO_WEB_SALES_SERIES, NEON_DATABASE_URL }) =>
  !MEXICO_WEB_SALES_TEST_FLOW || Boolean(MEXICO_WEB_SALES_SERIES && NEON_DATABASE_URL), {
  path: ['MEXICO_WEB_SALES_TEST_FLOW'], message: 'El circuito de prueba requiere PostgreSQL y una serie de pedidos exclusiva de la web.',
}).refine(settings => !settings.FACTURA_DIGITAL_SANDBOX_INVOICES || Boolean(
  settings.FACTURA_DIGITAL_ENVIRONMENT === 'sandbox' && settings.FACTURA_DIGITAL_SANDBOX_API_KEY
  && settings.FACTURA_DIGITAL_SANDBOX_ISSUER_RFC && settings.FACTURA_DIGITAL_SANDBOX_ISSUER_REGIME
  && settings.FACTURA_DIGITAL_SANDBOX_EXPEDITION_POSTAL_CODE && settings.NEON_DATABASE_URL
  && (settings.NODE_ENV !== 'production' || (settings.MEXICO_WEB_SALES_TEST_FLOW && settings.FACTURA_DIGITAL_SANDBOX_PILOT_FOLIO)),
), {
  path: ['FACTURA_DIGITAL_SANDBOX_INVOICES'],
  message: 'El timbrado de Factura Digital requiere la llave y los datos del emisor del sandbox, PostgreSQL y el folio de prueba si el ERP está en producción.',
}).refine(({ FACTURAMA_SANDBOX_PRODUCTION_FOLIO, FACTURAMA_SANDBOX_INVOICES, FACTURAMA_SANDBOX_USER, FACTURAMA_SANDBOX_PASSWORD,
  MEXICO_WEB_SALES_TEST_FLOW, NEON_DATABASE_URL }) => !FACTURAMA_SANDBOX_PRODUCTION_FOLIO ||
  Boolean(FACTURAMA_SANDBOX_INVOICES && FACTURAMA_SANDBOX_USER && FACTURAMA_SANDBOX_PASSWORD
    && MEXICO_WEB_SALES_TEST_FLOW && NEON_DATABASE_URL), {
  path: ['FACTURAMA_SANDBOX_PRODUCTION_FOLIO'], message: 'El folio de demostración requiere el circuito de prueba, PostgreSQL y las credenciales sandbox.',
}).refine(({ MEXICO_WEB_SALES_SERIES, MEXICO_WEB_SALES_OMNIS_SERIES }) =>
  !MEXICO_WEB_SALES_SERIES || !MEXICO_WEB_SALES_OMNIS_SERIES, {
  path: ['MEXICO_WEB_SALES_OMNIS_SERIES'], message: 'Configura una sola serie para el piloto de Ventas.',
}).refine(({ MEXICO_WEB_SALES_OMNIS_SERIES, MEXICO_WEB_SALES_OMNIS_LAST_NUMBER }) =>
  Boolean(MEXICO_WEB_SALES_OMNIS_SERIES) === (MEXICO_WEB_SALES_OMNIS_LAST_NUMBER !== undefined), {
  path: ['MEXICO_WEB_SALES_OMNIS_LAST_NUMBER'], message: 'Indica la serie de OMNIS y su último consecutivo juntos.',
}).refine(({ MEXICO_WEB_SALES_REMISSION_OMNIS_SERIES, MEXICO_WEB_SALES_REMISSION_OMNIS_LAST_NUMBER }) =>
  Boolean(MEXICO_WEB_SALES_REMISSION_OMNIS_SERIES) === (MEXICO_WEB_SALES_REMISSION_OMNIS_LAST_NUMBER !== undefined), {
  path: ['MEXICO_WEB_SALES_REMISSION_OMNIS_LAST_NUMBER'], message: 'Indica la serie de remisiones y su último consecutivo juntos.',
}).refine(({ MEXICO_WEB_SALES_INVOICE_OMNIS_SERIES, MEXICO_WEB_SALES_INVOICE_OMNIS_LAST_NUMBER }) =>
  Boolean(MEXICO_WEB_SALES_INVOICE_OMNIS_SERIES) === (MEXICO_WEB_SALES_INVOICE_OMNIS_LAST_NUMBER !== undefined), {
  path: ['MEXICO_WEB_SALES_INVOICE_OMNIS_LAST_NUMBER'], message: 'Indica la serie de facturas y su último consecutivo juntos.',
}).refine(({ MEXICO_WEB_PURCHASE_ORDER_OMNIS_SERIES, MEXICO_WEB_PURCHASE_ORDER_OMNIS_LAST_NUMBER }) =>
  Boolean(MEXICO_WEB_PURCHASE_ORDER_OMNIS_SERIES) === (MEXICO_WEB_PURCHASE_ORDER_OMNIS_LAST_NUMBER !== undefined), {
  path: ['MEXICO_WEB_PURCHASE_ORDER_OMNIS_LAST_NUMBER'], message: 'Indica la serie de órdenes de compra y su último consecutivo juntos.',
}).refine(({ MEXICO_WEB_PURCHASE_RECEPTION_OMNIS_SERIES, MEXICO_WEB_PURCHASE_RECEPTION_OMNIS_LAST_NUMBER }) =>
  Boolean(MEXICO_WEB_PURCHASE_RECEPTION_OMNIS_SERIES) === (MEXICO_WEB_PURCHASE_RECEPTION_OMNIS_LAST_NUMBER !== undefined), {
  path: ['MEXICO_WEB_PURCHASE_RECEPTION_OMNIS_LAST_NUMBER'], message: 'Indica la serie de recepciones y su último consecutivo juntos.',
}).refine(({ WEB_SESSION_CROSS_ORIGIN_PATH, WEB_SESSION_ORIGIN }) =>
  !WEB_SESSION_CROSS_ORIGIN_PATH || httpsOrigin.safeParse(WEB_SESSION_ORIGIN).success, {
  path: ['WEB_SESSION_ORIGIN'], message: 'La sesión entre dominios requiere el origen HTTPS exacto del frontend.',
});

export const env = envSchema.parse(process.env);
