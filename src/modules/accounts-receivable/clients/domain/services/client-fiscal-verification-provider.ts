import type { FiscalValues } from '../entities/client-fiscal.js';

export type FiscalVerificationMode = 'facturandola-sandbox' | 'factura-digital-sandbox' | 'factura-digital-production';

export type FiscalProviderResult =
  | { status: 'checked'; fields: Record<keyof FiscalValues, boolean | null> }
  | { status: 'invalid-response' | 'unsupported-regime' }
  | { status: 'unavailable'; reason: 'not-configured' | 'temporary' | 'no-credits' };

export interface ClientFiscalVerificationProvider {
  readonly mode: FiscalVerificationMode | null;
  verify(values: Readonly<FiscalValues>): Promise<FiscalProviderResult>;
}
