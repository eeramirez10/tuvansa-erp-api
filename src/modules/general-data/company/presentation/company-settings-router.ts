import { Router, type Request } from 'express';
import { z } from 'zod';
import { ApplicationError } from '../../../../shared/domain/errors/application-error.js';
import type { WebIdentity } from '../../users/domain/user-directory.js';
import { sessionRequired } from '../../users/infrastructure/postgres-web-access.js';
import { noSessionCache, requireSessionOrigin, sessionToken } from '../../users/presentation/web-session-http.js';
import type { CompanySettings } from '../application/company-settings.js';
import { companySections, type CompanyActions, type CompanySection } from '../domain/company-settings.js';

export interface CompanyAccess {
  authenticate(token?: string): Promise<WebIdentity | null>;
  session(user: WebIdentity): Promise<{ capabilities: {
    generalData: boolean; companyDetails: boolean; companyActions: CompanyActions;
  } }>;
}

const sectionName = z.enum(companySections);
const patchCompany = z.strictObject({
  revision: z.int().nonnegative(),
  requestKey: z.uuid(),
  values: z.record(z.string().min(1).max(64), z.union([z.string().max(32767), z.number(), z.boolean(), z.null()]))
    .refine(value => Object.keys(value).length > 0 && Object.keys(value).length <= 300, 'Envía de 1 a 300 campos.'),
});

const ensure = (allowed: boolean) => {
  if (!allowed) throw new ApplicationError('Tu grupo no tiene permiso para esta opción.', 'GENERAL_DATA_FORBIDDEN', 403);
};

function companyDetails(result: CompanySection, actions: CompanyActions) {
  const { name, alias, warehouse, currency, vatRate, createdAt, lastClosedAt,
    captureFrom, captureUntil, fiscalFrom, fiscalUntil, invoiceType, creditNoteType } = result.values;
  return { ...result, actions, name, alias, warehouse, currency, vatRate, createdAt, lastClosedAt,
    captureFrom, captureUntil, fiscalFrom, fiscalUntil, invoiceType, creditNoteType };
}

export function createCompanySettingsRouter(access: CompanyAccess, company: CompanySettings): Router {
  const router = Router();
  const session = async (req: Request) => {
    const user = await access.authenticate(sessionToken(req));
    if (!user) throw sessionRequired();
    const { capabilities } = await access.session(user);
    ensure(capabilities.generalData);
    return { user, capabilities };
  };

  router.use(noSessionCache);
  router.get('/', async (req, res) => {
    const { capabilities } = await session(req);
    if (z.object({ contextual: z.literal('true').optional() }).parse(req.query).contextual) ensure(capabilities.companyDetails);
    res.json({ data: companyDetails(await company.read('general'), capabilities.companyActions) });
  });
  router.get('/:section', async (req, res) => {
    const { capabilities } = await session(req);
    const section = sectionName.parse(req.params.section);
    if (section !== 'general') ensure(capabilities.companyActions[section]);
    res.json({ data: await company.read(section) });
  });
  router.patch('/:section', async (req, res) => {
    requireSessionOrigin(req);
    const { user, capabilities } = await session(req);
    const section = sectionName.parse(req.params.section);
    ensure(capabilities.companyActions[section]);
    const { requestKey, revision, values } = patchCompany.parse(req.body);
    res.json({ data: await company.save(user.id, requestKey, section, revision, values) });
  });
  return router;
}

