import { ApplicationError } from '../../../../shared/domain/errors/application-error.js';
import { NotFoundError } from '../../../../shared/domain/errors/not-found-error.js';
import {
  validSpecialTag, type CompanyField, type CompanyOverlay, type CompanySection, type CompanySectionName,
  type CompanySettingsStore, type CompanyValue, type CompanyValues, type ReadCompanySection,
} from '../domain/company-settings.js';

const invalid = (message: string) => new ApplicationError(message, 'COMPANY_SETTINGS_INVALID', 422);
const invalidField = (field: CompanyField) => invalid('Revisa el valor de «' + field.label + '».');
const codeFields = new Set(['invoiceType', 'creditNoteType', 'warehouse', 'taxId', 'postalCode']);
const allowedWhitespace = new Set([9, 10, 13]);
const newParameter = [
  { key: 'newTag', label: 'Clave', group: 'Agregar parámetro', type: 'text', maxLength: 64 },
  { key: 'newValue', label: 'Valor', group: 'Agregar parámetro', type: 'text', maxLength: 1000 },
] as const satisfies readonly CompanyField[];

function validateField(value: CompanyValue, field: CompanyField): CompanyValue {
  if (field.type === 'boolean' && typeof value === 'boolean') return value;
  if (field.type === 'choice' && field.options?.some(option => option.value === value)) return value;
  if (field.type === 'number' && typeof value === 'number' && Number.isFinite(value)) {
    const precision = String(field.step ?? 1).split('.')[1]?.length ?? (field.step === 1e-8 ? 8 : 0);
    if (value >= (field.min ?? -Infinity) && value <= (field.max ?? Infinity) && Number(value.toFixed(precision)) === value) return value;
  }
  if (field.type === 'date') {
    if (value === null) return value;
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const parsed = new Date(value + 'T00:00:00Z');
      if (!Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value && value > '1900-12-31') return value;
    }
  }
  if ((field.type === 'text' || field.type === 'textarea') && typeof value === 'string') {
    const text = codeFields.has(field.key) ? value.trim().toUpperCase() : value.trim();
    const validCharacters = Array.from(text).every(character => {
      const code = character.charCodeAt(0);
      return code >= 32 || allowedWhitespace.has(code);
    });
    if (text.length <= (field.maxLength ?? Infinity) && (!field.required || text) && validCharacters) {
      if (field.key === 'postalCode' && text && !/^\d{5}$/.test(text)) throw invalidField(field);
      if (['invoiceType', 'creditNoteType'].includes(field.key) && text && !/^[A-Z0-9]{1,2}$/.test(text)) throw invalidField(field);
      return text;
    }
  }
  throw invalidField(field);
}

function validateDates(values: CompanyValues) {
  const { captureFrom, captureUntil, fiscalUntil } = values;
  if (!captureFrom && (captureUntil || fiscalUntil)) throw invalid('Captura el inicio común de captura y ejercicio.');
  if (typeof captureFrom === 'string') {
    if (typeof captureUntil === 'string' && captureUntil < captureFrom) {
      throw invalid('El fin de captura debe ser igual o posterior al inicio.');
    }
    if (typeof fiscalUntil === 'string' && fiscalUntil < captureFrom) {
      throw invalid('El fin del ejercicio debe ser igual o posterior al inicio.');
    }
  }
}

function validateCurrencies(values: CompanyValues) {
  const used = new Set<string>();
  for (let i = 1; i <= 9; i++) {
    const name = String(values['currencyName' + i] ?? '').trim().toLocaleUpperCase('es-MX');
    const rate = Number(values['currencyRate' + i] ?? 0);
    if (name && rate <= 0) throw invalid('La paridad de cada moneda activa debe ser mayor a cero.');
    if (i === 1 && !name) throw invalid('Captura el nombre de la moneda base.');
    if (name && used.has(name)) throw invalid('Las monedas deben tener nombres distintos.');
    if (name) used.add(name);
  }
}

function validateCommissionRows(values: CompanyValues) {
  const used = new Set<string>();
  for (const [key, family] of Object.entries(values)) {
    if (!key.startsWith('family') || typeof family !== 'string' || !family) continue;
    const index = key.slice(6);
    const uppercaseFamily = family.toLocaleUpperCase('es-MX');
    const first = Number(values['limit1' + index]);
    const second = Number(values['limit2' + index]);
    if (used.has(uppercaseFamily)) throw invalid('La familia está repetida.');
    if (!first || second <= first) throw invalid('El límite 1 debe ser mayor a cero y el límite 2 mayor al límite 1.');
    used.add(uppercaseFamily);
  }
}

export class CompanySettings {
  constructor(private readonly native: ReadCompanySection, private readonly store: CompanySettingsStore) {}

  async readWithOverlay(section: CompanySectionName, overlay: CompanyOverlay): Promise<CompanySection> {
    const base = await this.native(section);
    if (!base) throw new NotFoundError('Empresa de México');
    const { revision, updatedAt, updatedBy, changes } = overlay;
    const values = { ...base.values, ...changes[section] };
    const fields = [...base.fields];
    if (section === 'general') {
      values.fiscalFrom = values.captureFrom ?? null;
      values.currency = changes.currencies?.currencyName1 ?? values.currency ?? '';
    }
    if (section === 'special-parameters') {
      const existing = new Set(fields.map(field => field.key));
      for (const key of Object.keys(values).filter(tag => !existing.has(tag) && validSpecialTag(tag))) {
        fields.push({ key, label: key, group: 'Parámetros especiales', type: 'text', maxLength: 1000 });
      }
      fields.push(...newParameter);
      values.newTag = '';
      values.newValue = '';
    }
    if (section === 'commission-volume') {
      const occupied = Object.keys(values).filter(key => key.startsWith('family') && values[key]);
      const count = Math.max(0, ...occupied.map(key => Number(key.slice(6)))) + 1;
      // Las altas se habilitan de una en una al cargar la siguiente revisión.
      for (let i = fields.length / 3 + 1; i <= count; i++) {
        for (const field of base.fields.slice(0, 3)) {
          const key = field.key.replace(/\d+$/, String(i));
          fields.push({ ...field, key, group: 'Familia ' + i });
          values[key] ??= field.type === 'text' ? '' : 0;
        }
      }
    }
    return { section, revision, updatedAt, updatedBy, fields, values };
  }

  async read(section: CompanySectionName) {
    return this.readWithOverlay(section, await this.store.load());
  }

  async save(actor: string, requestKey: string, section: CompanySectionName, revision: number, values: CompanyValues) {
    return this.store.save(actor, requestKey, section, revision, values, async overlay => {
      const base = await this.readWithOverlay(section, overlay);
      const editable = new Map(base.fields.filter(field => !field.readOnly).map(field => [field.key, field]));
      const changes = Object.fromEntries(Object.entries(values).map(([key, value]) => {
        const field = editable.get(key);
        if (!field) throw invalid('El campo «' + key + '» no admite cambios en esta sección.');
        return [key, validateField(value, field)];
      }));
      if (section === 'special-parameters') {
        const { newTag, newValue } = changes;
        if (typeof newTag === 'string' && newTag) {
          if (!validSpecialTag(newTag)) throw invalid('Captura una clave de parámetro válida.');
          if ([...editable.keys()].some(key => key.toUpperCase() === newTag.toUpperCase())) {
            throw invalid('La clave de parámetro ya existe.');
          }
          changes[newTag] = newValue ?? '';
        } else if (newValue) throw invalid('Captura la clave del nuevo parámetro.');
        delete changes.newTag;
        delete changes.newValue;
      }
      const merged = { ...base.values, ...changes };
      if (section === 'general' && ['captureFrom', 'captureUntil', 'fiscalUntil'].some(key => key in changes)) validateDates(merged);
      if (section === 'currencies') validateCurrencies(merged);
      if (section === 'commission-volume') validateCommissionRows(merged);
      overlay.changes[section] = { ...overlay.changes[section], ...changes };
      return this.readWithOverlay(section, overlay);
    });
  }
}

