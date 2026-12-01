import { readHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import type { UserAccess } from '../../domain/user-directory.js';

export async function findRestrictedClients(access: UserAccess): Promise<ReadonlySet<number>> {
  const { classifier, parameter, company } = access;
  if (!classifier || !Number.isInteger(classifier) || classifier < 1 || classifier > 9 || !parameter) return new Set();
  const filter = company ? " AND CLICIA IN (0,?)" : "";
  const rows = await readHistory<{ id: number }>(
    "SELECT CLISEQ AS id FROM FCLI WHERE TRIM(SUBSTRING(CLIPAR" + classifier + ",2,9)) = ?" + filter,
    company ? [parameter.trim(), company] : [parameter.trim()],
  );
  return new Set(rows.map(row => Number(row.id)));
}
