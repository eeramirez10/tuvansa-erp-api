import { z } from 'zod';
import type { FiscalValues } from '../../domain/entities/client-fiscal.js';
import type { ClientFiscalVerificationProvider, FiscalProviderResult } from '../../domain/services/client-fiscal-verification-provider.js';

const responseSchema = z.object({
  data: z.tuple([z.object({
    rfc: z.string(),
    lrfc_exists: z.union([z.boolean(), z.literal(0), z.literal(1)]),
  })]),
});

export class FacturandolaClientFiscalVerification implements ClientFiscalVerificationProvider {
  readonly mode = 'facturandola-sandbox';

  constructor(private readonly fetcher: typeof fetch = fetch) {}

  async verify({ taxId }: Readonly<FiscalValues>): Promise<FiscalProviderResult> {
    const response = await this.fetcher('https://api-sandbox.facturandola.com/api/v1/tools/rfc/validate', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ rfcs: [taxId] }),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return { status: 'unavailable', reason: 'temporary' };
    }

    const parsed = responseSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success || parsed.data.data[0].rfc !== taxId) return { status: 'invalid-response' };
    const exists = parsed.data.data[0].lrfc_exists;
    return {
      status: 'checked',
      fields: { taxId: exists === true || exists === 1, name: null, postalCode: null, fiscalRegime: null },
    };
  }
}
