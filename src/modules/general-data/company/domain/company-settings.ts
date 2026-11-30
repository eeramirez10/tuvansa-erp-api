export const companySections = [
  'general', 'currencies', 'accounts', 'address', 'special-parameters', 'commission-volume', 'inventory-specifications',
] as const;
export type CompanySectionName = (typeof companySections)[number];

export const companyActionPermissions = {
  general: 'MCIA21',
  currencies: 'ECIA#1/61',
  accounts: 'ECIA#1/47',
  address: 'ECIA#1/109',
  'special-parameters': 'ECIA#1/96',
  'commission-volume': 'MCIA49',
  'inventory-specifications': 'ECIA#1/126',
  key: 'MCIA36',
  'csd-key': 'ECIA#1/201B',
  'cfd-tools': 'MCIA/17',
  joy: 'ECIA#1/58',
  tty: 'ECIA#1/36',
} as const;

export type CompanyActions = Record<keyof typeof companyActionPermissions | 'csd', boolean>;
export const companyPermissionLabels = {
  'MCIA21': 'Editar datos de la empresa',
  'ECIA#1/61': 'Monedas',
  'ECIA#1/47': 'Cuentas',
  'ECIA#1/109': 'Dirección',
  'ECIA#1/96': 'Parámetros Esp.',
  'MCIA49': 'Vol. Comisiones',
  'ECIA#1/126': 'Especific Inv.',
  'MCIA36': 'Clave de autorización',
  'ECIA#1/201B': 'Clave de los CSD',
  'MCIA/17': 'Utilidades de CFDs',
  'ECIA#1/58': 'JOY',
  'ECIA#1/36': 'TTY.DRV',
} as const satisfies Record<(typeof companyActionPermissions)[keyof typeof companyActionPermissions], string>;

export function companyActions(generalData: boolean, allowed: (permission: string) => boolean): CompanyActions {
  const result = { csd: generalData };
  return Object.assign(result, Object.fromEntries(Object.entries(companyActionPermissions)
    .map(([action, permission]) => [action, generalData && allowed(permission)]))) as CompanyActions;
}

export type CompanyValue = string | number | boolean | null;
export type CompanyValues = Record<string, CompanyValue>;
const specialTagPattern = /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/;
const protectedTag = /(?:PASS(?:WORD|WD)|CONTRASE(?:ÑA|NA)|SECRETO?|TOKEN|CLAVE|PRIVATE_?KEY|API_?KEY|^LTD_VERS$|^newTag$|^newValue$)/i;
export const validSpecialTag = (tag: string) => specialTagPattern.test(tag) && !protectedTag.test(tag);
export type CompanyField = {
  key: string;
  label: string;
  group: string;
  type: 'text' | 'number' | 'date' | 'boolean' | 'textarea' | 'choice';
  readOnly?: boolean;
  maxLength?: number;
  min?: number;
  max?: number;
  step?: number;
  required?: boolean;
  options?: readonly { value: string; label: string }[];
};
export type CompanyBaseSection = { fields: CompanyField[]; values: CompanyValues };
export type CompanyRevision = {
  revision: number;
  updatedBy: string | null;
  updatedAt: string | null;
};
export type CompanySection = CompanyBaseSection & CompanyRevision & { section: CompanySectionName };
export type CompanyOverlay = CompanyRevision & { changes: Partial<Record<CompanySectionName, CompanyValues>> };
export type ReadCompanySection = (section: CompanySectionName) => Promise<CompanyBaseSection | null>;

export interface CompanySettingsStore {
  load(): Promise<CompanyOverlay>;
  save(actor: string, requestKey: string, section: CompanySectionName, revision: number, values: CompanyValues,
    apply: (overlay: CompanyOverlay) => Promise<CompanySection>): Promise<CompanySection>;
}

export const emptyCompanyOverlay: CompanyOverlay = { revision: 0, updatedAt: null, updatedBy: null, changes: {} };

