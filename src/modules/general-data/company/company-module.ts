import type { Router } from 'express';
import { webAccess } from '../users/users-module.js';
import { CompanySettings } from './application/company-settings.js';
import { readMysqlCompanySection } from './infrastructure/datasources/mysql-company-settings.js';
import { postgresCompanySettings } from './infrastructure/datasources/postgres-company-settings.js';
import { createCompanySettingsRouter } from './presentation/company-settings-router.js';

export const createCompanyModule = (): Router => createCompanySettingsRouter(
  webAccess, new CompanySettings(readMysqlCompanySection, postgresCompanySettings),
);

