import type { ClientFiscalVerificationProvider, FiscalProviderResult } from '../../domain/services/client-fiscal-verification-provider.js';

export class UnconfiguredClientFiscalVerificationProvider implements ClientFiscalVerificationProvider {
  readonly sandbox = null;

  async verify(): Promise<FiscalProviderResult> {
    return { status: 'unavailable', reason: 'not-configured' };
  }
}
