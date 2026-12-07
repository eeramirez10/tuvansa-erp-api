import { PGlite } from '@electric-sql/pglite';
import { expect, it, vi } from 'vitest';
import type { env as appEnv } from '../src/config/env.js';
import { LegacyMysqlSupplierPanelsDataSource } from '../src/modules/accounts-payable/suppliers/infrastructure/datasources/legacy-mysql-supplier-panels-data-source.js';
import { legacyMysqlPool } from '../src/shared/infrastructure/database/legacy-mysql-pool.js';
import { connectPostgres } from '../src/shared/infrastructure/database/postgres-pool.js';

vi.mock('../src/config/env.js', async (importOriginal) => {
  const { env } = await importOriginal<{ env: typeof appEnv }>();
  return { env: { ...env, ERP_HISTORY_SOURCE: 'postgres' } };
});
vi.mock('../src/shared/infrastructure/database/postgres-pool.js', async (importOriginal) => ({
  ...await importOriginal<object>(), connectPostgres: vi.fn(),
}));

it('lee Facturas en PostgreSQL con los filtros de México y las fechas del histórico', async () => {
  const db = new PGlite();
  const mysql = vi.spyOn(legacyMysqlPool, 'execute');
  vi.mocked(connectPostgres).mockResolvedValue({
    query: (sql, values) => db.query(sql, values),
    release() {},
  });
  try {
    await db.exec(`
      CREATE SCHEMA omnis_history;
      CREATE TABLE omnis_history.fprv (prvseq numeric, prvcod text, prvnom text, prvsact numeric);
      INSERT INTO omnis_history.fprv VALUES (9,'000009','Proveedor de prueba',100),(10,'000010','Otro proveedor',0);
      CREATE TABLE omnis_history.fdoc (
        dseq numeric, prvseq numeric, dmulticia numeric, dnum text, dfecha text, dvence text, dcantf numeric,
        dreferellos text, drefer text, desfact numeric, dfechapago text, dfechapedido text, dest numeric
      );
      INSERT INTO omnis_history.fdoc VALUES
        (21,9,1,'RA0021','2025-02-08','2025-04-09',0,'FAC-2','OA001',2,'2026-12-07 00:00:00','2025-01-17',0),
        (20,9,1,'RA0020','2025-01-25','2025-03-26',1196.43,'FAC-1','OA001',2,'1900-12-31','2025-01-17 08:00:00',0),
        (22,9,1,'GA0022','2025-02-08','2025-02-08',-5,'','',3,'0000-00-00','0000-00-00',0),
        (23,9,2,'RA0023','2025-02-08',NULL,1,'','',2,NULL,NULL,0),
        (24,9,1,'RA0024','2025-02-08',NULL,1,'','',2,NULL,NULL,1),
        (25,9,1,'RA0025','2025-02-08',NULL,1,'','',1,NULL,NULL,0),
        (26,10,1,'RA0026','2025-02-08',NULL,1,'','',2,NULL,NULL,0);
    `);
    const source = new LegacyMysqlSupplierPanelsDataSource();
    const result = await source.findPanel(9, 'invoices');
    expect(result?.supplier).toEqual({ id: 9, code: '000009', name: 'Proveedor de prueba', currentBalance: 100 });
    expect(result?.items).toEqual([
      { id: 20, company: 1, document: 'RA0020', date: '2025-01-25', dueDate: '2025-03-26', amount: 1196.43,
        reference: 'FAC-1', secondaryReference: 'OA001', status: 2, paidAt: '1900-12-31', orderedAt: '2025-01-17', delayDays: 8 },
      { id: 21, company: 1, document: 'RA0021', date: '2025-02-08', dueDate: '2025-04-09', amount: 0,
        reference: 'FAC-2', secondaryReference: 'OA001', status: 2, paidAt: '2026-12-07', orderedAt: '2025-01-17', delayDays: 22 },
      { id: 22, company: 1, document: 'GA0022', date: '2025-02-08', dueDate: '2025-02-08', amount: -5,
        reference: '', secondaryReference: '', status: 3, paidAt: '0000-00-00', orderedAt: '0000-00-00', delayDays: null },
    ]);
    expect(await source.findPanel(11, 'invoices')).toBeNull();
    expect(mysql).not.toHaveBeenCalled();
  } finally {
    mysql.mockRestore();
    vi.mocked(connectPostgres).mockReset();
    await db.close();
  }
}, 15_000);
