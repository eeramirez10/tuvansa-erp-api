import { z } from 'zod';
import type { FiscalValues } from '../../domain/entities/client-fiscal.js';
import type { ClientFiscalVerificationProvider, FiscalProviderResult } from '../../domain/services/client-fiscal-verification-provider.js';

const responseSchema = z.object({ code: z.number(), short: z.string(), sat_code: z.string().optional() });
const mismatches: Readonly<Partial<Record<string, keyof FiscalValues>>> = {
  CFDI40143: 'taxId',
  CFDI40144: 'name',
  CFDI40145: 'name',
  CFDI40146: 'name',
  CFDI40147: 'postalCode',
  CFDI40148: 'postalCode',
  CFDI40157: 'fiscalRegime',
  CFDI40158: 'fiscalRegime',
};

export class FacturaDigitalClientFiscalVerification implements ClientFiscalVerificationProvider {
  readonly sandbox = 'factura-digital';

  constructor(private readonly apiKey: string, private readonly fetcher: typeof fetch = fetch) {}

  async verify(values: Readonly<FiscalValues>): Promise<FiscalProviderResult> {
    const response = await this.fetcher('https://sandbox-app.facturadigital.com.mx/api/v5/validator/fiscalinfo', {
      redirect: 'error',
      signal: AbortSignal.timeout(62_000),
      headers: {
        Accept: 'application/json',
        'X-Api-Key': this.apiKey,
        Rfc: values.taxId,
        Nombre: values.name,
        Codigopostal: values.postalCode,
        Regimen: values.fiscalRegime,
      },
    });
    if (!response.ok && response.status !== 400) {
      await response.body?.cancel().catch(() => {});
      return { status: 'unavailable', reason: 'temporary' };
    }
    const parsed = responseSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) return { status: 'invalid-response' };
    const { code, short, sat_code: satCode } = parsed.data;
    if (response.ok && code === 200 && short === 'OK') {
      return { status: 'checked', fields: { taxId: true, name: true, postalCode: true, fiscalRegime: true } };
    }
    if (code !== 400 || short !== 'Wrong Data' || !satCode) return { status: 'invalid-response' };
    if (satCode === 'CFDI40161') return { status: 'unsupported-regime' };

    const field = mismatches[satCode];
    if (!field) return { status: 'invalid-response' };
    return {
      status: 'checked',
      fields: { taxId: null, name: null, postalCode: null, fiscalRegime: null, [field]: false },
    };
  }
}
