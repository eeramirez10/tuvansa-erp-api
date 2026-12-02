import { z } from 'zod';
import type { FiscalValues } from '../../domain/entities/client-fiscal.js';
import type { ClientFiscalVerificationProvider, FiscalProviderResult } from '../../domain/services/client-fiscal-verification-provider.js';

const resultSchema = z.object({
  ExistRfc: z.boolean(),
  MatchName: z.boolean(),
  MatchZipCode: z.boolean(),
  MatchFiscalRegime: z.boolean(),
});

export class FacturamaClientFiscalVerification implements ClientFiscalVerificationProvider {
  readonly configured = true;
  private readonly authorization: string;

  constructor(user: string, password: string, private readonly fetcher: typeof fetch = fetch) {
    this.authorization = 'Basic ' + Buffer.from(user + ':' + password, 'utf8').toString('base64');
  }

  async verify(values: Readonly<FiscalValues>): Promise<FiscalProviderResult> {
    const result = await this.fetcher('https://apisandbox.facturama.mx/customers/validate', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
      headers: { Authorization: this.authorization, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        Rfc: values.taxId,
        Name: values.name,
        ZipCode: values.postalCode,
        FiscalRegime: Number(values.fiscalRegime),
      }),
    });
    if (!result.ok) {
      await result.body?.cancel().catch(() => {});
      return { status: 'unavailable', reason: 'temporary' };
    }

    const parsed = resultSchema.safeParse(await result.json().catch(() => null));
    if (!parsed.success) return { status: 'invalid-response' };
    const { ExistRfc, MatchName, MatchZipCode, MatchFiscalRegime } = parsed.data;
    return {
      status: 'checked',
      fields: {
        taxId: ExistRfc,
        name: ExistRfc ? MatchName : null,
        postalCode: ExistRfc ? MatchZipCode : null,
        fiscalRegime: ExistRfc ? MatchFiscalRegime : null,
      },
    };
  }
}
