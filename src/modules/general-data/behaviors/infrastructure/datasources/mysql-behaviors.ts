import { readHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import type { ReadBehaviorFlags } from '../../domain/behavior.js';

export const readMysqlBehaviorFlags: ReadBehaviorFlags = async () => {
  // Derived read of the company field referenced by the native procedures.
  const [row] = await readHistory<{ flags: string | null }>(
    'SELECT CIACOMPORTA AS flags FROM FCIA WHERE CIASEQ=? AND CIAALIAS=? LIMIT 1', [1, 'TUVANSA'],
  );
  return row?.flags;
};
