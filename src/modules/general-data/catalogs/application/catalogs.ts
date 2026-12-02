import { ApplicationError } from '../../../../shared/domain/errors/application-error.js';
import { ConflictError } from '../../../../shared/domain/errors/conflict-error.js';
import { NotFoundError } from '../../../../shared/domain/errors/not-found-error.js';
import { catalogFields, catalogIdentity } from '../domain/catalog-fields.js';
import { catalogDefinitions, comparable, effectiveCatalog, falmcatKinds, isFalmcatKind, sameIdentity,
  type CatalogCapabilities, type CatalogCommand, type CatalogFields, type CatalogFilter, type CatalogKind,
  type CatalogRecord, type CatalogScope, type CatalogStore, type NativeCatalogs } from '../domain/catalog.js';

const invalid = (message: string) => new ApplicationError(message, 'CATALOG_INVALID', 400);
export const catalogDenied = () => new ApplicationError('Tu grupo no tiene permiso para esta opción.', 'GENERAL_DATA_FORBIDDEN', 403);
const order = new Intl.Collator('es', { sensitivity: 'base', numeric: false });

export class Catalogs {
  constructor(private readonly native: NativeCatalogs, private readonly store: CatalogStore) {}

  async scope(kind: CatalogKind, company: number) {
    const scope = await this.native.scope(kind, company);
    if (!scope.warehousesEnabled) {
      throw new ApplicationError('Esta versión no tiene habilitado el módulo de multialmacenes.', 'MULTIWAREHOUSE_DISABLED', 409);
    }
    return scope;
  }

  filter(kind: CatalogKind, scope: CatalogScope, filter: CatalogFilter, permissions: CatalogCapabilities[CatalogKind]) {
    const group = filter.group ?? scope.defaultGroup;
    if ((kind === 'parameters' || kind === 'families') && group !== scope.defaultGroup && !permissions.groups[group]) throw catalogDenied();
    if (group && !scope.groups.some(item => item.code === group)) throw invalid('El grupo solicitado no existe.');
    const module = filter.module ?? 0;
    if (kind !== 'parameters' && filter.module !== undefined) throw invalid('Este catálogo no admite filtro por módulo.');
    if (kind === 'parameters' && module !== 0 && !permissions.modules[module]) throw catalogDenied();
    return { ...filter, group, module };
  }

  private async records(kind: CatalogKind, company: number) {
    const [native, overrides] = await Promise.all([this.native.records(kind, company), this.store.all(kind)]);
    return effectiveCatalog(native, overrides).filter(row => row.company === 0 || row.company === company);
  }

  private rows(kind: CatalogKind, records: CatalogRecord[], filter: Required<CatalogFilter>) {
    const search = comparable(filter.search);
    const description = catalogIdentity[kind].description;
    return records.filter(row => !row.deleted && row.group === filter.group
      && (kind !== 'parameters' || row.fields.AGTIPO === filter.module)
      && (!search || comparable(row.code).includes(search) || comparable(String(row.fields[description] ?? '')).includes(search)))
      .sort((a, b) => order.compare(a.code, b.code) || b.company - a.company || a.id - b.id);
  }

  async list(kind: CatalogKind, company: number, filter: Required<CatalogFilter>, offset: number, limit: number) {
    const rows = this.rows(kind, await this.records(kind, company), filter);
    const key = catalogIdentity[kind].description;
    return { total: rows.length, items: rows.slice(offset, offset + limit).map(row => ({
      id: row.id, code: row.code, group: row.group, company: row.company, description: row.fields[key],
    })) };
  }

  async detail(kind: CatalogKind, scope: CatalogScope, filter: CatalogFilter, permissions: CatalogCapabilities[CatalogKind],
    id?: number, direction?: 'next' | 'previous') {
    const records = await this.records(kind, scope.company);
    const anchor = id === undefined ? undefined : records.find(row => row.id === id && !row.deleted);
    if (id !== undefined && !anchor) throw new NotFoundError(catalogDefinitions[kind].label);
    const selection = this.filter(kind, scope, {
      ...filter,
      group: filter.group ?? anchor?.group,
      module: filter.module ?? (kind === 'parameters' && anchor ? Number(anchor.fields.AGTIPO) : undefined),
    }, permissions);
    const rows = this.rows(kind, records, selection);
    const current = id === undefined ? 0 : rows.findIndex(row => row.id === id);
    if (id !== undefined && current < 0) throw new NotFoundError(catalogDefinitions[kind].label);
    const index = current + (direction === 'next' ? 1 : direction === 'previous' ? -1 : 0);
    const row = rows[index];
    return row ? { ...publicRecord(kind, row), hasNext: index < rows.length - 1, hasPrevious: index > 0 } : null;
  }

  save(kind: CatalogKind, scope: CatalogScope, actor: string, requestKey: string, input: CatalogCommand,
    permissions: CatalogCapabilities[CatalogKind]) {
    const command = 'fields' in input ? { ...input, fields: validateFields(kind, input.fields) } : input;
    const isCreate = command.action === 'create';
    const isDuplicate = command.action === 'duplicate';
    const isRemove = command.action === 'remove';
    let base: CatalogRecord | undefined;
    return this.store.mutate(kind, scope.company, actor, requestKey, command, async overlays => {
      const native = await this.native.records(kind, scope.company);
      const records = effectiveCatalog(native, overlays).filter(row => row.company === 0 || row.company === scope.company);
      const source = isCreate ? undefined : records.find(row => row.id === command.id && !row.deleted);
      if (!isCreate && !source) throw new NotFoundError(catalogDefinitions[kind].label);
      if (!isCreate && source?.revision !== command.revision) {
        throw new ConflictError('La ficha cambió. Consulta la revisión actual antes de guardar.', 'CATALOG_REVISION_CONFLICT');
      }
      const typed = isFalmcatKind(kind);
      const company = kind === 'warehouses' ? scope.company : typed ? source?.company ?? 0 : 0;
      if (source && source.company !== company && !isDuplicate) throw catalogDenied();
      const group = isCreate ? command.group : source!.group;
      const module = isCreate ? command.module : kind === 'parameters' ? Number(source!.fields.AGTIPO) : undefined;
      this.filter(kind, scope, { search: '', group, module }, permissions);
      const id = isCreate || isDuplicate ? null : source!.id;
      const code = isCreate || isDuplicate ? normalizeCode(kind, command.code, group) : source!.code;
      if (id === null && records.some(row => (typed || row.company === company) && row.group === group && comparable(row.code) === comparable(code))) {
        throw new ConflictError('La clave ya existe en este catálogo. Se conserva la referencia de los documentos.', 'CATALOG_CODE_EXISTS');
      }
      const previous = id === null ? undefined : overlays.find(row => row.id === id);
      if (previous && !sameIdentity(source!, previous)) {
        throw new ConflictError('La identidad de la ficha cambió en el origen.', 'CATALOG_IDENTITY_CONFLICT');
      }
      base = id === null ? undefined : native.find(row => row.id === id);
      const changes = 'fields' in command ? command.fields : {};
      const fields = id === null
        ? newFields(kind, source, code, group, company, module, changes)
        : { ...previous?.fields, ...changes };
      const effective = { ...base?.fields, ...fields };
      const description = catalogIdentity[kind].description;
      if (!isRemove && (id === null || Object.hasOwn(changes, description)) && !String(effective[description] ?? '').trim()) {
        throw invalid('Captura la descripción.');
      }
      if (kind === 'families' && (isRemove || id === null || Object.hasOwn(changes, 'FAMPADRE'))) {
        validateFamily(records, source, group, effective, isRemove);
      }
      if (kind === 'units' && isRemove && await this.native.unitInUse?.(code)) {
        throw new ConflictError('La unidad está ligada a un producto.', 'CATALOG_UNIT_IN_USE');
      }
      return { id, legacy: Boolean(base), company, code, group, fields, deleted: isRemove,
        revision: id === null ? 1 : source!.revision + 1, updatedBy: actor };
    }, saved => publicRecord(kind, { ...saved, fields: { ...base?.fields, ...saved.fields } }));
  }
}

function publicRecord(kind: CatalogKind, record: CatalogRecord): CatalogRecord {
  if (kind !== 'parameters') return record;
  return { ...record, fields: { ...record.fields,
    AVAILABLE: Number(record.fields.AGCREDITO ?? 0) - Number(record.fields.AGSALDO ?? 0) } };
}

function normalizeCode(kind: CatalogKind, raw: string, group: string) {
  const code = raw.trim().toUpperCase();
  const maxLength = kind === 'families' && group ? 3 : catalogIdentity[kind].maxLength;
  if (!code || code.length > maxLength || !/^[\p{L}\p{N}_.-]+$/u.test(code)) {
    throw invalid(`Captura una clave de hasta ${maxLength} caracteres.`);
  }
  if (kind === 'cost-centers' && !/^[1-9][0-9]*$/.test(code)) {
    throw invalid('Captura un número de centro de costos mayor que cero.');
  }
  if (kind === 'price-lists' && !/^(?:[1-9]|1[0-3])$/.test(code)) {
    throw invalid('Captura un número de lista entre 1 y 13.');
  }
  if (kind === 'tailoring' && !/^(?:0[1-9]|[12][1-9])$/.test(code)) {
    throw invalid('Captura una clave entre 01 y 09, 11 y 19 o 21 y 29.');
  }
  return code;
}

function newFields(kind: CatalogKind, source: CatalogRecord | undefined, code: string, group: string,
  company: number, module: number | undefined, changes: CatalogFields): CatalogFields {
  const editable = catalogFields[kind].filter(field => !field.readOnly);
  const fields = Object.fromEntries(editable.map(field => [field.key, source?.fields[field.key] ??
    (field.type === 'boolean' ? false : field.type === 'date' || field.type === 'datetime' ? null
      : field.type === 'number' || field.type === 'choice' ? 0 : '')]));
  const keys: CatalogFields = kind === 'families' ? { FAMTNUM: group + code, FAMT: group }
    : kind === 'parameters' ? { AGTNUM: group + code, AGT: group, AGTIPO: module ?? 0 }
    : kind === 'warehouses' ? { CATMULTICIA: company, CATTIPO: '', CATKEY: '',
      CATALTA: new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Mexico_City' }).format(new Date()) }
      : isFalmcatKind(kind) ? { CATTIPO: falmcatKinds[kind], CATKEY: falmcatKinds[kind] + code, CATCIA: company } : {};
  return { ...fields, ...changes, ...keys, [catalogIdentity[kind].code]: code };
}

function validateFields(kind: CatalogKind, values: CatalogFields): CatalogFields {
  const definitions = new Map(catalogFields[kind].map(field => [field.key, field]));
  return Object.fromEntries(Object.entries(values).map(([key, value]) => {
    const field = definitions.get(key);
    if (!field || field.readOnly) throw invalid(`El campo ${key} no se puede editar.`);
    const { type, min, max, maxLength, step, options, label } = field;
    const valid = type === 'text' || type === 'textarea'
      ? typeof value === 'string' && value.length <= (maxLength ?? 255)
      : type === 'boolean' ? typeof value === 'boolean'
        : type === 'date' || type === 'datetime'
          ? value === null || (typeof value === 'string' && isDate(value, type === 'datetime'))
          : typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER
            && value >= (min ?? -Infinity) && value <= (max ?? Infinity)
            && (!options || options.some(option => option.value === value))
            && (step !== 1 || Number.isInteger(value));
    if (!valid) throw invalid(`${label} tiene un valor inválido.`);
    return [key, typeof value === 'string' && type !== 'textarea' ? value.trim() : value];
  }));
}

function isDate(value: string, time: boolean) {
  if (!(time ? /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?$/ : /^\d{4}-\d\d-\d\d$/).test(value)) return false;
  const date = new Date(time ? value + 'Z' : value);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, value.length) === value;
}

function validateFamily(records: CatalogRecord[], source: CatalogRecord | undefined, group: string,
  fields: CatalogFields, removing: boolean) {
  const active = records.filter(row => !row.deleted && row.group === group);
  const parentCode = (row: CatalogRecord) => comparable(String(row.fields.FAMPADRE ?? ''));
  const resolve = (key: string) => key ? active.find(row => comparable(row.code) === key)
    ?? active.find(row => comparable(group + row.code) === key) : undefined;
  if (removing) {
    if (active.some(row => row.id !== source?.id && resolve(parentCode(row))?.id === source?.id)) {
      throw new ConflictError('La familia tiene registros hijos. Cambia su familia padre antes de darla de baja.', 'FAMILY_HAS_CHILDREN');
    }
    return;
  }
  const parent = comparable(String(fields.FAMPADRE ?? ''));
  if (!parent) return;
  const visited = new Set<number>(source ? [source.id] : []);
  let next = parent;
  while (next) {
    const row = resolve(next);
    if (!row) throw invalid('La familia padre debe existir en el mismo grupo.');
    if (visited.has(row.id)) throw invalid('La relación padre-hijo forma un ciclo.');
    visited.add(row.id);
    next = parentCode(row);
  }
}

