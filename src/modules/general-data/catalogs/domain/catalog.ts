export const falmcatKinds = {
  'price-lists': 'LIS',
  tariffs: 'ARA',
  policies: 'POL',
  'cost-centers': 'CEN',
  locations: 'LOC',
  tailoring: 'SAS',
  titles: 'TIT',
} as const;
export type FalmcatKind = keyof typeof falmcatKinds;
export const isFalmcatKind = (kind: string): kind is FalmcatKind => Object.hasOwn(falmcatKinds, kind);
export const catalogKinds = ['units', 'parameters', 'families', 'warehouses',
  'price-lists', 'tariffs', 'policies', 'cost-centers', 'locations', 'tailoring', 'titles'] as const;
export type CatalogKind = typeof catalogKinds[number];
export type CatalogAction = 'next' | 'previous' | 'search' | 'create' | 'edit' | 'remove' | 'duplicate';

export interface CatalogDefinition {
  label: string;
  entry: string;
  actions: Partial<Record<CatalogAction, string>>;
}

function falmcatDefinition(label: string, entry: string): CatalogDefinition {
  return {
    label, entry,
    actions: { next: entry, previous: entry, search: entry, create: entry, edit: entry },
  };
}

export const catalogDefinitions: Record<CatalogKind, CatalogDefinition> = {
  units: {
    label: 'Unidades de medida', entry: 'MCATALOGOS2',
    actions: { next: 'ECIA#6/3', previous: 'ECIA#6/4', search: 'ECIA#6/21',
      create: 'ECIA#6/6', edit: 'ECIA#6/7', remove: 'ECIA#6/5', duplicate: 'ECIA#4/37' },
  },
  parameters: {
    label: 'Parámetros', entry: 'MCATALOGOS4',
    actions: { next: 'ECIA#2/14', previous: 'ECIA#2/15', search: 'ECIA#2/16',
      create: 'ECIA#2/17', edit: 'ECIA#2/119', remove: 'ECIA#2/18' },
  },
  families: {
    label: 'Familias', entry: 'MCATALOGOS5',
    actions: { next: 'MCIA#2F/9', previous: 'MCIA#2F/10', search: 'MCIA#2F/11',
      create: 'MCIA#2F/12', edit: 'MCIA#2F/14', remove: 'MCIA#2F/13' },
  },
  warehouses: {
    label: 'Almacenes', entry: 'MCATALOGOS6',
    actions: { next: 'ECIA#16/3', previous: 'ECIA#16/13', search: 'ECIA#16/5',
      create: 'ECIA#16/6', edit: 'ECIA#16/7' },
  },
  'price-lists': falmcatDefinition('Listas de precios', 'MCAT1'),
  tariffs: falmcatDefinition('Aranceles', 'MCAT2'),
  policies: falmcatDefinition('Políticas', 'MCAT3'),
  'cost-centers': falmcatDefinition('Centros de costos', 'MCAT4'),
  locations: falmcatDefinition('Localizaciones', 'MCAT4'),
  tailoring: falmcatDefinition('Sastrería', 'MCAT4'),
  titles: falmcatDefinition('Títulos', 'MCAT16'),
};

export const parameterGroupPermission = (group: string) => `ECIA#2/${19 + Number(group)}`;
export const parameterModulePermission = (module: number) => `ECIA#2/${61 + Math.min(module, 4)}`;
export const familyGroupPermission = (group: string) =>
  group === '8' || group === '9' ? `ECIA#2F/${19 + Number(group)}`
    : /^[1-7]$/.test(group) ? `MCIA#2F/${14 + Number(group)}` : 'MCIA#2F/21';
const parameterGroups = Array.from({ length: 9 }, (_, index) => String(index + 1));
export const familyGroups = [...parameterGroups, ...'ABCDEFGHIJK'];

export const catalogPermissionKeys = [...new Set([
  ...Object.values(catalogDefinitions).flatMap(definition => [definition.entry, ...Object.values(definition.actions)]),
  ...parameterGroups.map(parameterGroupPermission),
  ...familyGroups.map(familyGroupPermission),
  ...Array.from({ length: 5 }, (_, index) => parameterModulePermission(index)),
])];

export type CatalogCapabilities = Record<CatalogKind, {
  open: boolean;
  actions: Record<CatalogAction, boolean>;
  groups: Record<string, boolean>;
  modules: Record<number, boolean>;
}>;

const actions: CatalogAction[] = ['next', 'previous', 'search', 'create', 'edit', 'remove', 'duplicate'];

export function catalogCapabilities(generalData: boolean, allowed: (key: string) => boolean): CatalogCapabilities {
  return Object.fromEntries(catalogKinds.map(kind => {
    const definition = catalogDefinitions[kind];
    const open = generalData && allowed(definition.entry);
    return [kind, { open,
      actions: Object.fromEntries(actions.map(action => {
        const permission = definition.actions[action];
        return [action, open && permission !== undefined && allowed(permission)];
      })),
      groups: kind === 'parameters' ? Object.fromEntries(parameterGroups.map(group =>
        [group, open && allowed(parameterGroupPermission(group))]))
        : kind === 'families' ? Object.fromEntries([...familyGroups, ...'LMNOPQRSTUVWXYZ0'].map(group =>
          [group, open && allowed(familyGroupPermission(group))])) : {},
      modules: kind === 'parameters' ? Object.fromEntries(Array.from({ length: 6 }, (_, module) =>
        [module, open && allowed(parameterModulePermission(module))])) : {},
    }];
  })) as CatalogCapabilities;
}

export type CatalogValue = string | number | boolean | null;
export type CatalogFields = Record<string, CatalogValue>;
export type CatalogField = {
  key: string;
  label: string;
  section: string;
  type: 'text' | 'textarea' | 'number' | 'date' | 'datetime' | 'choice' | 'boolean';
  maxLength?: number;
  min?: number;
  max?: number;
  step?: number;
  options?: Array<{ value: number; label: string }>;
  readOnly?: boolean;
};

export type CatalogIdentity = { id: number; code: string; group: string; company: number };
export type CatalogOverlay = CatalogIdentity & {
  legacy: boolean;
  deleted: boolean;
  fields: CatalogFields;
  revision: number;
  updatedAt: string;
  updatedBy: string;
};

export type CatalogRecord = CatalogIdentity & {
  fields: CatalogFields;
  revision: number;
  updatedAt: string | null;
  updatedBy: string | null;
  deleted: boolean;
};

export type CatalogGroup = { code: string; label: string };
export type CatalogScope = {
  company: number;
  defaultGroup: string;
  groups: CatalogGroup[];
  warehousesEnabled: boolean;
};
export type CatalogFilter = { search: string; group?: string | undefined; module?: number | undefined };
export type CatalogCommand =
  | { action: 'create'; code: string; group: string; module?: number | undefined; fields: CatalogFields }
  | { action: 'edit'; id: number; revision: number; fields: CatalogFields }
  | { action: 'duplicate'; id: number; revision: number; code: string; fields: CatalogFields }
  | { action: 'remove'; id: number; revision: number };

export interface NativeCatalogs {
  scope(kind: CatalogKind, company: number): Promise<CatalogScope>;
  records(kind: CatalogKind, company: number): Promise<CatalogRecord[]>;
  unitInUse?(code: string): Promise<boolean>;
}

export interface CatalogStore {
  all(kind: CatalogKind): Promise<CatalogOverlay[]>;
  mutate(kind: CatalogKind, company: number, actor: string, requestKey: string, command: CatalogCommand,
    process: (overlays: CatalogOverlay[]) => Promise<Omit<CatalogOverlay, 'id' | 'updatedAt'> & { id: number | null }>,
    result: (overlay: CatalogOverlay) => CatalogRecord): Promise<CatalogRecord>;
}

export const comparable = (value: string) => value.trim().normalize('NFD').replace(/\p{M}/gu, '').toUpperCase();
export function sameIdentity(left: CatalogIdentity, right: CatalogIdentity) {
  return left.id === right.id && comparable(left.code) === comparable(right.code)
    && comparable(left.group) === comparable(right.group) && left.company === right.company;
}

export function effectiveCatalog(native: CatalogRecord[], overlays: CatalogOverlay[]) {
  const saved = new Map(overlays.map(row => [row.id, row]));
  const effective = native.map(row => {
    const override = saved.get(row.id);
    return override?.legacy && sameIdentity(row, override)
      ? { ...row, ...override, fields: { ...row.fields, ...override.fields } }
      : row;
  });
  return [...effective, ...overlays.filter(row => !row.legacy)];
}

