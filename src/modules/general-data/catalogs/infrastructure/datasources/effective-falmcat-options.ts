import { effectiveCatalog, type FalmcatKind } from '../../domain/catalog.js';
import { mysqlCatalogs } from './mysql-catalogs.js';
import { postgresCatalogs } from './postgres-catalogs.js';

export async function effectiveFalmcatOptions(kind: FalmcatKind, company: number) {
  const [native, overlays] = await Promise.all([mysqlCatalogs.records(kind, company), postgresCatalogs.all(kind)]);
  return effectiveCatalog(native, overlays)
    .filter(row => !row.deleted && (row.company === company || row.company === 0))
    .sort((a, b) => a.id - b.id)
    .map(row => ({ code: row.code, description: String(row.fields.CATDESCR ?? '') }));
}

export async function effectiveCostCenters(company: number) {
  return (await effectiveFalmcatOptions('cost-centers', company))
    .filter(({ code }) => /^[1-9]\d*$/.test(code))
    .sort((a, b) => Number(a.code) - Number(b.code))
    .map(({ code, description }) => ({ code, name: description }));
}
