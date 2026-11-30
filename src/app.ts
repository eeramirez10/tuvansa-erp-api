import { createAccountingReportsModule } from './modules/accounting/reports/accounting-reports-module.js';
import cors from 'cors';
import express from 'express';
import type { Express, RequestHandler } from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { createClientsModule } from './modules/accounts-receivable/clients/clients-module.js';
import { createSuppliersModule } from './modules/accounts-payable/suppliers/suppliers-module.js';
import { createAccountingPoliciesModule } from './modules/accounting/policies/accounting-policies-module.js';
import { createMovementsModule } from './modules/inventories/movements/movements-module.js';
import { createProductsModule } from './modules/inventories/products/products-module.js';
import { createInventoryReportsModule } from './modules/inventories/reports/inventory-reports-module.js';
import { createPurchaseOrdersModule } from './modules/purchasing/purchase-orders/purchase-orders-module.js';
import { createPurchaseReceptionsModule } from './modules/purchasing/purchase-receptions/purchase-receptions-module.js';
import { createInvoicingModule } from './modules/sales/invoicing/invoicing-module.js';
import { createOrdersModule } from './modules/sales/orders/orders-module.js';
import { createSalesReportsModule } from './modules/sales/reports/sales-reports-module.js';
import { createCollectionCommissionsModule } from './modules/sales/commissions/collection-commissions-module.js';
import { createBankingModule } from './modules/treasury/banking/banking-module.js';
import { createCompaniesRouter } from './modules/companies/presentation/http/companies-routes.js';
import { createMovementTypesModule } from './modules/general-data/movement-types/movement-types-module.js';
import { createCatalogsModule } from './modules/general-data/catalogs/catalogs-module.js';
import { createBehaviorsModule } from './modules/general-data/behaviors/behaviors-module.js';
import { webAccess } from './modules/general-data/users/users-module.js';
import { createUserDirectoryRouter, createWebSessionRouter } from './modules/general-data/users/presentation/web-access-router.js';
import { webSessionCors } from './modules/general-data/users/presentation/web-session-http.js';
import { createBusinessAccess } from './modules/general-data/users/presentation/business-access.js';
import { errorHandler } from './shared/infrastructure/http/error-handler.js';
import { notFoundHandler } from './shared/infrastructure/http/not-found-handler.js';
import { postgresWriteBoundary } from './shared/infrastructure/http/postgres-write-boundary.js';

export const createApp = (businessAccess: RequestHandler = createBusinessAccess(token => webAccess.authenticate(token))): Express => {
  const app = express();

  app.disable('x-powered-by');
  if (env.TRUST_PROXY) app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cors(webSessionCors));
  app.use(express.json());
  app.use(env.API_PREFIX, postgresWriteBoundary);

  app.get('/health', (_request, response) => {
    response.json({ status: 'ok' });
  });

  app.use(`${env.API_PREFIX}/companies`, createCompaniesRouter());
  app.use(`${env.API_PREFIX}/session`, createWebSessionRouter(webAccess));
  app.use(`${env.API_PREFIX}/general-data`, createUserDirectoryRouter(webAccess));
  app.use(`${env.API_PREFIX}/general-data`, createMovementTypesModule());
  app.use(`${env.API_PREFIX}/general-data/catalogs`, createCatalogsModule());
  app.use(`${env.API_PREFIX}/general-data/behaviors`, createBehaviorsModule());
  app.use(env.API_PREFIX, businessAccess);
  app.use(`${env.API_PREFIX}/accounts-receivable/clients`, createClientsModule());
  app.use(`${env.API_PREFIX}/accounts-payable/suppliers`, createSuppliersModule());
  app.use(`${env.API_PREFIX}/accounting/policies`, createAccountingPoliciesModule());
  app.use(`${env.API_PREFIX}/accounting/reports`, createAccountingReportsModule());
  app.use(`${env.API_PREFIX}/inventories/products`, createProductsModule());
  app.use(`${env.API_PREFIX}/inventories/movements`, createMovementsModule());
  app.use(`${env.API_PREFIX}/inventories/reports`, createInventoryReportsModule());
  app.use(`${env.API_PREFIX}/purchasing/purchase-orders`, createPurchaseOrdersModule());
  app.use(`${env.API_PREFIX}/purchasing/purchase-receptions`, createPurchaseReceptionsModule());
  app.use(`${env.API_PREFIX}/sales/orders`, createOrdersModule());
  app.use(`${env.API_PREFIX}/sales/invoices`, createInvoicingModule());
  app.use(`${env.API_PREFIX}/sales/reports`, createSalesReportsModule());
  app.use(`${env.API_PREFIX}/sales/reports`, createCollectionCommissionsModule());
  app.use(`${env.API_PREFIX}/treasury/bank-accounts`, createBankingModule());

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
};
