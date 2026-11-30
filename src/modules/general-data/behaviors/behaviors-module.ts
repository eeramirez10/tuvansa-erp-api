import { webAccess } from '../users/users-module.js';
import { readMysqlBehaviorFlags } from './infrastructure/datasources/mysql-behaviors.js';
import { createBehaviorsRouter } from './presentation/behaviors-router.js';

export const createBehaviorsModule = () => createBehaviorsRouter(webAccess, readMysqlBehaviorFlags);
