import { Router } from 'express';
import { createCompanyModule } from '../company/company-module.js';
import { webAccess } from '../users/users-module.js';
import { MovementCatalog } from './application/movement-catalog.js';
import { mysqlGeneralData } from './infrastructure/datasources/mysql-general-data.js';
import { postgresMovementTypes } from './infrastructure/datasources/postgres-movement-types.js';
import { createMovementCatalogRouter } from './presentation/movement-catalog-router.js';

export const createMovementTypesModule = (): Router => Router()
  .use('/company', createCompanyModule())
  .use(createMovementCatalogRouter(webAccess, new MovementCatalog(mysqlGeneralData, postgresMovementTypes)));
