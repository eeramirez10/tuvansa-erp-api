import { PGlite } from '@electric-sql/pglite';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import type { env as appEnv } from '../src/config/env.js';
import { legacyMysqlPool } from '../src/shared/infrastructure/database/legacy-mysql-pool.js';
import { connectPostgres } from '../src/shared/infrastructure/database/postgres-pool.js';

vi.mock('../src/config/env.js', async (importOriginal) => {
  const { env } = await importOriginal<{ env: typeof appEnv }>();
  return { env: { ...env, ERP_HISTORY_SOURCE: 'postgres', NEON_DATABASE_URL: 'postgres://test/unused' } };
});

vi.mock('../src/shared/infrastructure/database/postgres-pool.js', async (importOriginal) => ({
  ...await importOriginal<object>(), connectPostgres: vi.fn(),
}));

it('agrupa gastos por cuenta con el vínculo nativo y distingue los históricos sin DSEQ', async () => {
  const db = new PGlite();
  const mysql = vi.spyOn(legacyMysqlPool, 'execute');
  vi.mocked(connectPostgres).mockResolvedValue({
    query: (sql, values) => db.query(sql, values),
    release() {},
  });
  const api = request(createApp((_req, _res, next) => next()));
  const expenses = (supplierId: number) => `/api/accounts-payable/suppliers/${supplierId}/expenses/purchased`;
  const empty = { items: [], summary: { amount: 0, negativeAmount: 0 } };

  try {
    await db.exec(`
      CREATE SCHEMA omnis_history;
      CREATE TABLE omnis_history.fprv (prvseq bigint, prvcod text, prvnom text, prvsact numeric, prvcta text);
      INSERT INTO omnis_history.fprv VALUES (9,'35341','Proveedor de prueba',0,'2001001'),(10,'30003','Sin gastos',0,'2001001');
      CREATE TABLE omnis_history.fbanmov (
        baseq bigint, prvseq bigint, bseq bigint, bames text, baimpor numeric, baimporneg numeric
      );
      INSERT INTO omnis_history.fbanmov VALUES
        (578141,9,1,'1',2071.20,0),
        (101,9,2,'1',60.15,12.75),
        (102,9,2,'1',-10.05,-2.50),
        (103,9,1,'1',8.67,-4.25),
        (104,9,1,'1',100,100),
        (105,9,1,'1',100,100),
        (106,9,1,'0',100,100),
        (107,9,3,'1',100,100),
        (108,9,1,'1',100,100);
      CREATE TABLE omnis_history.fbenc (bseq bigint, bcod text, bnombre text);
      INSERT INTO omnis_history.fbenc VALUES
        (1,'1115002','Almacén'),(2,'1115001','Fletes'),(3,'2001001','Cuenta del proveedor');
      CREATE TABLE omnis_history.fcia (ciaseq bigint, ciakyt int);
      INSERT INTO omnis_history.fcia VALUES (1,0),(2,0);
      CREATE TABLE omnis_history.fdoc (dseq bigint, dest int, dmulticia int);
      INSERT INTO omnis_history.fdoc VALUES
        (1,0,1),(2,0,1),(3,0,2),(4,1,1);
    `);

    const missingLink = await api.get(expenses(9)).expect(200);
    expect(missingLink.body.data).toMatchObject({
      ...empty,
      unavailableReason: 'El histórico no incluye el vínculo entre los movimientos y sus documentos de compra.',
    });

    await db.exec(`
      ALTER TABLE omnis_history.fbanmov ADD COLUMN dseq bigint;
      UPDATE omnis_history.fbanmov SET dseq = CASE baseq
        WHEN 102 THEN 2
        WHEN 104 THEN 3
        WHEN 105 THEN 4
        WHEN 108 THEN 999
        ELSE 1 END
      WHERE baseq <> 578141;
    `);

    const grouped = await api.get(expenses(9)).expect(200);
    expect(grouped.body.data.items).toEqual([
      { id: 101, expenseCode: '1115001', description: 'Fletes', amount: 50.1, negativeAmount: 10.25 },
      { id: 103, expenseCode: '1115002', description: 'Almacén', amount: 8.67, negativeAmount: -4.25 },
    ]);
    expect(grouped.body.data.summary).toEqual({ amount: 58.77, negativeAmount: 6 });
    expect(grouped.body.data).not.toHaveProperty('unavailableReason');

    await db.exec('UPDATE omnis_history.fcia SET ciakyt=1 WHERE ciaseq=1');
    const differentState = await api.get(expenses(9)).expect(200);
    expect(differentState.body.data.items.map((row: { id: number }) => row.id)).toEqual([105]);

    const emptySupplier = await api.get(expenses(10)).expect(200);
    expect(emptySupplier.body.data).toMatchObject(empty);
    expect(emptySupplier.body.data).not.toHaveProperty('unavailableReason');
    await api.get(expenses(11)).expect(404);
    expect(mysql).not.toHaveBeenCalled();
  } finally {
    mysql.mockRestore();
    vi.mocked(connectPostgres).mockReset();
    await db.close();
  }
}, 15_000);
