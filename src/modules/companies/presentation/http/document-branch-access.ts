import type { Response } from 'express';
import { z } from 'zod';
import { ApplicationError } from '../../../../shared/domain/errors/application-error.js';
import type { UserAccess } from '../../../general-data/users/domain/user-directory.js';
import { listCompanies } from '../../application/company-catalog.js';

export const documentBranchQuery = z.object({ companyId: z.coerce.number().int().positive().default(1) });

export function requireDocumentBranch(id: number, response: Response): number {
  if (!listCompanies().some(company => company.id === id)) {
    throw new ApplicationError('La multicía solicitada no existe.', 'COMPANY_NOT_FOUND', 404);
  }
  const user = response.locals.userAccess as UserAccess | undefined;
  if (user?.company && user.company !== id) {
    throw new ApplicationError('Tu usuario no tiene acceso operativo a esta multicía.', 'DOCUMENT_BRANCH_FORBIDDEN', 403);
  }
  return id;
}
