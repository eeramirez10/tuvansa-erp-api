export const mexicoCompany = 1;
export const companyPermission = 'MCIA1';
export const movementCatalogPermission = 'MCATALOGOS1';
export const movementPermissions = {
  next: 'ECIA#4/34', previous: 'ECIA#4/35', search: 'ECIA#4/36', create: 'ECIA#4/37', edit: 'ECIA#4/38',
} as const;

export interface CompanyDetails {
  name: string;
  alias: string;
  warehouse: string;
  currency: string;
  vatRate: number;
  createdAt: string | null;
  lastClosedAt: string | null;
  captureFrom: string | null;
  captureUntil: string | null;
  fiscalFrom: string | null;
  fiscalUntil: string | null;
  invoiceType: string;
  creditNoteType: string;
}

export const movementDefaults = {
  description: '', number: 0, numberWidth: 0, seriesLength: 0,
  vat: 0, borderVat: 0, exportVat: 0, vatWithholding: 0, incomeWithholding: 0,
  receivablesEffect: 0, inventoryEffect: 0, agentEffect: 0, salesEffect: 0, bankEffect: 0, termEffect: 0,
  warehouse: '', sequenceType: '', convertTo: '', franchiseConvertTo: '', businessConvertTo: '', groupConvertTo: '',
  cfd: 0, acceptsTransfers: false, webReservation: false, accountMode: 0, account: '',
  format: '', adHoc: false, noPadding: false, copies: 0,
  length: 0, spacing: 0, topMargin: 0, bottomMargin: 0, beforeText: '', afterText: '',
  title1: '', title2: '', title3: '', title4: '', title5: '', text1: '', text2: '', users: '',
};

export type MovementSettings = typeof movementDefaults;
export type MovementIdentity = { id: number; company: number; module: number; code: string };
export type MovementType = MovementIdentity & {
  settings: MovementSettings;
  lastFolio: number;
  revision: number;
  updatedAt: string | null;
  updatedBy: string | null;
};
export type MovementChanges = Partial<MovementSettings>;
export type MovementOverlay = MovementIdentity & {
  legacy: boolean; changes: MovementChanges; revision: number; updatedAt: string; updatedBy: string;
};
export type MovementCommand =
  | { action: 'create'; code: string; module: number; settings: MovementChanges }
  | { action: 'edit'; id: number; revision: number; settings: MovementChanges }
  | { action: 'duplicate'; id: number; revision: number; code: string; settings: MovementChanges };

export interface MovementFilters {
  search: string;
  company?: number | undefined;
  module?: number | undefined;
}

export interface NativeGeneralData {
  company(): Promise<CompanyDetails | null>;
  types(): Promise<MovementType[]>;
}

export interface MovementStore {
  all(): Promise<MovementOverlay[]>;
  mutate(actor: string, requestKey: string, command: MovementCommand, readNative: () => Promise<MovementType[]>): Promise<MovementType>;
}

export const normalizeMovementCode = (code: string) => code.trim().toUpperCase();

export function matchesLegacyIdentity(native: MovementIdentity, overlay: MovementIdentity): boolean {
  return native.id === overlay.id && native.company === overlay.company && native.module === overlay.module &&
    normalizeMovementCode(native.code) === normalizeMovementCode(overlay.code);
}

export function applyMovementOverlays(native: MovementType[], overlays: MovementOverlay[]): MovementType[] {
  const overrides = new Map(overlays.filter(row => row.legacy).map(row => [row.id, row]));
  const existing = native.map(row => {
    const override = overrides.get(row.id);
    if (!override || !matchesLegacyIdentity(row, override)) return row;
    return {
      ...row, settings: { ...row.settings, ...override.changes }, revision: override.revision,
      updatedAt: override.updatedAt, updatedBy: override.updatedBy,
    };
  });
  return [...existing, ...overlays.filter(row => !row.legacy).map(newMovementType)];
}

export function newMovementType(row: MovementOverlay): MovementType {
  const { id, company, module, code, revision, updatedAt, updatedBy } = row;
  return { id, company, module, code, revision, updatedAt, updatedBy, lastFolio: 0,
    settings: { ...movementDefaults, ...row.changes } };
}
