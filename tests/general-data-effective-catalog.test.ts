import { beforeEach, describe, expect, it, vi } from 'vitest';
import { effectiveCatalogRelation, prepareEffectiveCatalogQuery } from '../src/modules/general-data/catalogs/infrastructure/datasources/effective-catalog-query.js';

const { all } = vi.hoisted(() => ({ all: vi.fn() }));
vi.mock('../src/modules/general-data/catalogs/infrastructure/datasources/postgres-catalogs.js', () => ({
  postgresCatalogs: { all },
}));

const example = {
  id: 20, legacy: true, code: 'KG', group: '', company: 0, deleted: false,
  fields: { UEQUIV: 2.5 },
};

describe('effective operational catalogs', () => {
  beforeEach(() => all.mockReset().mockResolvedValue([]));

  it('preserves the MySQL query and bind values when there are no matching overrides', async () => {
    const query = await prepareEffectiveCatalogQuery(
      "SELECT * FROM {{funidad::u}} LEFT JOIN {{FFAM:f}} ON f.FAMSEQ=? WHERE u.UCOD='?'", [12],
    );
    expect(query).toEqual({ sql: "SELECT * FROM funidad u LEFT JOIN FFAM AS f ON f.FAMSEQ=? WHERE u.UCOD='?'", values: [12] });
    expect(all.mock.calls).toEqual([['units'], ['families']]);
  });

  it('preserves placeholder order around edits and repeated references', async () => {
    all.mockImplementation((kind) => Promise.resolve(kind === 'units' ? [example] : []));
    const edited = effectiveCatalogRelation('FUNIDAD', [example]);
    const { sql, values } = await prepareEffectiveCatalogQuery(
      "SELECT '?' AS text, ? FROM {{FUNIDAD:u}} JOIN {{FFAM:f}} ON f.FAMSEQ=? JOIN {{FUNIDAD!::b}} ON b.USEQ=?",
      [100, 200, 300],
    );
    expect(sql).toContain('CASE WHEN edits.set_UEQUIV THEN edits.UEQUIV');
    expect(sql).toContain('edits.USEQ=native.USEQ AND UPPER(edits.identity_code)=UPPER(TRIM(native.UCOD))');
    expect(sql).toContain('JOIN FFAM AS f');
    expect(values).toEqual([100, ...edited.values, 200, ...edited.values, 300]);
  });

  it('applies a removal to capture only and retains its original identity for historical queries', () => {
    const removed = { ...example, fields: {}, deleted: true };
    expect(effectiveCatalogRelation('FUNIDAD', [removed]).sql).toContain('WHERE COALESCE(edits.deleted,0)=0');
    expect(effectiveCatalogRelation('FUNIDAD', [removed], true).sql).toBeNull();
  });

  it('lets existing scope predicates distinguish local warehouses and other FALMCAT data', () => {
    const legacy = { ...example, company: 1, code: 'QA', fields: { CATDESCR: 'Prueba' } };
    const local = { ...legacy, legacy: false, id: 5_000_000_000, code: 'WB', fields: {
      CATALM: 'WB', CATDESCR: 'Almacén de prueba', CATMULTICIA: 1,
    }};
    const query = effectiveCatalogRelation('FALMCAT', [legacy, local]);
    expect(query.sql).toContain("edits.identity_company=native.CATMULTICIA AND native.CATTIPO=''");
    expect(query.sql).toContain('UNION ALL SELECT');
    expect(query.values).toContain(5_000_000_000);
    expect(query.values).toContain('Almacén de prueba');
  });
});

