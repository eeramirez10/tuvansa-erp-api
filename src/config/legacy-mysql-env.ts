import 'dotenv/config';
import { z } from 'zod';

export const legacyMysqlEnvSchema = z.object({
  LEGACY_DB_HOST: z.string().min(1).optional(),
  LEGACY_DB_PORT: z.coerce.number().int().positive().default(3306),
  LEGACY_DB_USER: z.string().min(1).optional(),
  LEGACY_DB_PASSWORD: z.string().optional(),
  LEGACY_DB_NAME: z.string().min(1).optional(),
  LEGACY_DB_SSL: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
});
