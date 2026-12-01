import { readHistory, usePostgresHistory } from '../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import { ApplicationError } from '../../../../shared/domain/errors/application-error.js';

type DocumentBranch = { id: number; warehouse: string; orderType: string; receptionType: string };

// Derivada de MMULTICIAS/21. CATCOD identifica la multicía operativa; las partidas tienen su propio PESUC/PLSUC.
export async function readDocumentBranch(id: number): Promise<DocumentBranch> {
  const postgres = usePostgresHistory();
  const filter = postgres
    ? "TRIM(CATTIPO)='CIA' AND TRIM(CATCOD)=? AND TRIM(CATKEY)=CONCAT('CIA',CAST(? AS text))"
    : "CATTIPO='CIA' AND CATCOD=? AND CATKEY=CONCAT('CIA',?)";
  const [branch] = await readHistory<DocumentBranch>(
    `SELECT CAST(CATCOD AS ${postgres ? 'integer' : 'UNSIGNED'}) AS id, TRIM(CATMCIAALM) AS warehouse,
        TRIM(CATMCIATMP) AS "orderType", TRIM(CATMCIATMR) AS "receptionType"
      FROM FALMCAT WHERE ${filter} ORDER BY CATSEQ LIMIT 1`,
    [String(id), String(id)],
  );
  if (!branch?.warehouse) throw new ApplicationError('La multicía no tiene un almacén operativo configurado.', 'DOCUMENT_BRANCH_UNAVAILABLE', 409);
  return branch;
}
