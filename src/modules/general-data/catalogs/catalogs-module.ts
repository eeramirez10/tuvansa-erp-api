import { webAccess } from '../users/users-module.js';
import { Catalogs } from './application/catalogs.js';
import { mysqlCatalogs } from './infrastructure/datasources/mysql-catalogs.js';
import { postgresCatalogs } from './infrastructure/datasources/postgres-catalogs.js';
import { createCatalogRouter } from './presentation/catalog-router.js';

export const createCatalogsModule = () => createCatalogRouter(webAccess, new Catalogs(mysqlCatalogs, postgresCatalogs));

