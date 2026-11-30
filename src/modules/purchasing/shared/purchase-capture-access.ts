import type { Response } from 'express';
import { requireDocumentBranch } from '../../companies/presentation/http/document-branch-access.js';
import type { MexicoPurchaseCapture, WebIdentity } from '../../general-data/users/domain/user-directory.js';
import { sessionRequired } from '../../general-data/users/infrastructure/postgres-web-access.js';
import { webAccess } from '../../general-data/users/users-module.js';

export async function requirePurchaseCapture(companyId: number, kind: MexicoPurchaseCapture, response: Response) {
  requireDocumentBranch(companyId, response);
  if (companyId !== 1) return undefined;
  const user = response.locals.webIdentity as WebIdentity | undefined;
  if (!user) throw sessionRequired();
  await webAccess.requireMexicoPurchaseCapture(user, kind);
  return user;
}
