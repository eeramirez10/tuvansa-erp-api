import { NotFoundError } from '../../../../shared/domain/errors/not-found-error.js';
import {
  applyMovementOverlays, normalizeMovementCode,
  type MovementCommand, type MovementFilters, type MovementStore, type MovementType, type NativeGeneralData,
} from '../domain/movement-type.js';

const compare = (a: MovementType, b: MovementType) =>
  normalizeMovementCode(a.code).localeCompare(normalizeMovementCode(b.code), 'es-MX') ||
  a.company - b.company || a.module - b.module || a.id - b.id;

const searchText = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').trim().toLocaleLowerCase('es-MX');

const matching = (types: MovementType[], filters: MovementFilters) => {
  const search = searchText(filters.search);
  return types.filter(row =>
    (filters.company === undefined || row.company === filters.company) &&
    (filters.module === undefined || row.module === filters.module) &&
    [row.code, row.settings.description].some(value => searchText(value).includes(search)),
  );
};

const find = (rows: MovementType[], id: number) => {
  const row = rows.find(candidate => candidate.id === id);
  if (!row) throw new NotFoundError('Tipo de movimiento');
  return row;
};

const detail = (row: MovementType, rows: MovementType[]) => ({
  ...row,
  hasPrevious: rows.some(other => compare(other, row) < 0),
  hasNext: rows.some(other => compare(other, row) > 0),
});

export class MovementCatalog {
  constructor(private readonly native: NativeGeneralData, private readonly store: MovementStore) {}

  async company() {
    const company = await this.native.company();
    if (!company) throw new NotFoundError('Empresa de México');
    return company;
  }

  private async types() {
    const [native, overlays] = await Promise.all([this.native.types(), this.store.all()]);
    return applyMovementOverlays(native, overlays).sort(compare);
  }

  async list(filters: MovementFilters, limit: number, offset: number) {
    const rows = matching(await this.types(), filters);
    return { total: rows.length, items: rows.slice(offset, offset + limit).map(({ id, code, company, module, settings }) =>
      ({ id, code, company, module, description: settings.description })) };
  }

  async first() {
    const rows = await this.types();
    return rows[0] ? detail(rows[0], rows) : null;
  }

  async get(id: number, filters: MovementFilters) {
    const rows = await this.types();
    return detail(find(rows, id), matching(rows, filters));
  }

  async adjacent(id: number, direction: 'next' | 'previous', filters: MovementFilters) {
    const rows = await this.types();
    const anchor = find(rows, id);
    const filtered = matching(rows, filters);
    const row = direction === 'next'
      ? filtered.find(other => compare(other, anchor) > 0)
      : filtered.findLast(other => compare(other, anchor) < 0);
    return row ? detail(row, filtered) : null;
  }

  save(actor: string, requestKey: string, command: MovementCommand) {
    return this.store.mutate(actor, requestKey, command, () => this.native.types());
  }
}
