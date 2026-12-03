import { createHash } from 'node:crypto';
import { ApplicationError } from '../../../../../shared/domain/errors/application-error.js';
import { ConflictError } from '../../../../../shared/domain/errors/conflict-error.js';
import { NotFoundError } from '../../../../../shared/domain/errors/not-found-error.js';
import type { FiscalValues, SaveClientFiscal } from '../../domain/entities/client-fiscal.js';
import type { ClientFiscalRepository } from '../../domain/repositories/client-fiscal-repository.js';
import type { ClientFiscalVerificationProvider } from '../../domain/services/client-fiscal-verification-provider.js';

type ReadEffectiveFiscal = (clientId: number) => Promise<{ values: FiscalValues } | null>;

function fiscalIssues(values: FiscalValues, onlyRfc: boolean) {
  const issues: Partial<Record<keyof FiscalValues, string>> = {};
  if (!/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(values.taxId)) issues.taxId = 'Captura un RFC válido en la ficha.';
  if (onlyRfc) return issues;
  if (!values.name || values.name.length > 254 || /[|\p{Cc}\uFFFE\uFFFF]/u.test(values.name)) {
    issues.name = 'Revisa el nombre o razón social en la ficha.';
  }
  if (!/^\d{5}$/.test(values.postalCode)) issues.postalCode = 'Captura un código postal fiscal de cinco dígitos.';
  if (!/^\d{3}$/.test(values.fiscalRegime) || values.fiscalRegime === '000') {
    issues.fiscalRegime = 'Captura un régimen fiscal de tres dígitos.';
  }
  return issues;
}

const unavailable = () => new ApplicationError('El proveedor de verificación fiscal no está disponible. Intenta validar de nuevo más tarde.',
  'FISCAL_PROVIDER_UNAVAILABLE', 503);
const changed = () => new ConflictError('Los datos fiscales cambiaron. Recarga los datos antes de validar.', 'FISCAL_DATA_CHANGED');

export class ClientFiscalUseCases {
  constructor(
    private readonly repository: ClientFiscalRepository,
    private readonly provider: ClientFiscalVerificationProvider,
    private readonly readEffectiveFiscal: ReadEffectiveFiscal,
  ) {}

  async get(clientId: number) {
    const data = await this.repository.find(clientId);
    if (data === null) throw new NotFoundError('Cliente');
    return { data: { ...data, verificationAvailable: this.provider.mode !== null } };
  }

  async save(clientId: number, input: SaveClientFiscal) {
    const result = await this.repository.save(clientId, input);
    if (result.status === 'not-found') throw new NotFoundError('Cliente');
    if (result.status === 'conflict') {
      throw new ConflictError('Los datos fiscales cambiaron. Cierre y vuelva a abrir la ventana.', 'FISCAL_DATA_CHANGED');
    }
    if (result.status !== 'saved') throw new Error('Unexpected fiscal save result');
    return {
      data: { ...result.data, verificationAvailable: this.provider.mode !== null },
      message: 'Datos guardados. Verificación pendiente en PROSCAI.',
    };
  }

  private async snapshot(clientId: number) {
    const fiscal = await this.readEffectiveFiscal(clientId);
    if (!fiscal) return null;
    const { values: { taxId, name, postalCode, fiscalRegime } } = fiscal;
    const version = createHash('sha256')
      .update(JSON.stringify([clientId, taxId, name, postalCode, fiscalRegime, this.provider.mode])).digest('hex');
    return { values: fiscal.values, version };
  }

  async preview(clientId: number) {
    const snapshot = await this.snapshot(clientId);
    if (!snapshot) throw new NotFoundError('Cliente');
    return {
      data: {
        ...snapshot,
        issues: fiscalIssues(snapshot.values, this.provider.mode === 'facturandola-sandbox'),
        verificationMode: this.provider.mode,
        sandbox: this.provider.mode === 'facturandola-sandbox' ? 'facturandola'
          : this.provider.mode === 'factura-digital-sandbox' ? 'factura-digital' : null,
        verificationAvailable: this.provider.mode !== null,
      },
    };
  }

  async verify(clientId: number, expectedVersion: string) {
    const { data: original } = await this.preview(clientId);
    if (original.version !== expectedVersion) throw changed();
    if (!original.verificationAvailable) {
      throw new ApplicationError('La verificación fiscal está deshabilitada.', 'FISCAL_VERIFICATION_UNAVAILABLE', 501);
    }
    if (Object.keys(original.issues).length) {
      throw new ApplicationError('Corrige los datos fiscales señalados en la ficha del cliente.', 'FISCAL_DATA_INVALID', 422);
    }
    const result = await this.provider.verify(original.values).catch(() => { throw unavailable(); });
    if (result.status === 'unavailable') {
      if (result.reason === 'no-credits') {
        throw new ApplicationError('Factura Digital no tiene créditos disponibles del módulo Validador.',
          'FISCAL_PROVIDER_NO_CREDITS', 503);
      }
      throw unavailable();
    }
    if (result.status === 'unsupported-regime') {
      throw new ApplicationError('Factura Digital no puede cotejar este régimen con el uso G03 de su prueba (CFDI40161).',
        'FISCAL_PROVIDER_UNSUPPORTED_REGIME', 422);
    }
    if (result.status !== 'checked') {
      throw new ApplicationError('El proveedor de verificación fiscal devolvió una respuesta que no se pudo interpretar.', 'FISCAL_PROVIDER_INVALID_RESPONSE', 502);
    }
    if ((await this.snapshot(clientId))?.version !== original.version) throw changed();
    return { data: { version: original.version, fields: result.fields } };
  }
}
