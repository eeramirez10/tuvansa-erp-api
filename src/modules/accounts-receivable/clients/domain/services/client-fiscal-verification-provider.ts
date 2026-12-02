import type { FiscalValues } from '../entities/client-fiscal.js';

export type FiscalVerificationSandbox = 'facturandola' | 'factura-digital';

export type FiscalProviderResult =
  | { status: 'checked'; fields: Record<keyof FiscalValues, boolean | null> }
  | { status: 'invalid-response' | 'unsupported-regime' }
  | { status: 'unavailable'; reason: 'not-configured' | 'temporary' };

export interface ClientFiscalVerificationProvider {
  readonly sandbox: FiscalVerificationSandbox | null;
  verify(values: Readonly<FiscalValues>): Promise<FiscalProviderResult>;
}
