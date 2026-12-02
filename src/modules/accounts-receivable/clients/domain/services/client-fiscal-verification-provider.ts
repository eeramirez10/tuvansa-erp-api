import type { FiscalValues } from '../entities/client-fiscal.js';

export type FiscalProviderResult =
  | { status: 'checked'; fields: Record<keyof FiscalValues, boolean | null> }
  | { status: 'invalid-response' }
  | { status: 'unavailable'; reason: 'not-configured' | 'temporary' };

export interface ClientFiscalVerificationProvider {
  readonly configured: boolean;
  verify(values: Readonly<FiscalValues>): Promise<FiscalProviderResult>;
}
