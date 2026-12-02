import type { Router } from 'express';
import { webAccess } from '../users/users-module.js';
import { readMysqlBehaviorFlags } from './infrastructure/datasources/mysql-behaviors.js';
import { createBehaviorsRouter } from './presentation/behaviors-router.js';

import {
  postgresBehaviorCatalog, purchaseOrderRetentionBehavior, receiveConfirmedPurchaseOrderBehavior, salesDiscountBehavior,
} from './infrastructure/datasources/postgres-behaviors.js';

export const createBehaviorsModule = (): Router => createBehaviorsRouter(
  webAccess, readMysqlBehaviorFlags, salesDiscountBehavior, purchaseOrderRetentionBehavior, receiveConfirmedPurchaseOrderBehavior,
  postgresBehaviorCatalog,
);
