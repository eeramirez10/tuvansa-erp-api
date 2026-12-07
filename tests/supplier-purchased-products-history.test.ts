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

it('concilia las compras, el desglose y el historial de precios en PostgreSQL', async () => {
  const db = new PGlite();
  const mysql = vi.spyOn(legacyMysqlPool, 'execute');
  vi.mocked(connectPostgres).mockResolvedValue({
    query: (sql, values) => db.query(sql, values),
    release() {},
  });
  const api = request(createApp((_req, _res, next) => next()));
  const products = (supplierId: number) => `/api/accounts-payable/suppliers/${supplierId}/products`;
  try {
    await db.exec(`
      CREATE SCHEMA omnis_history;
      CREATE TABLE omnis_history.fprv (prvseq bigint, prvcod text, prvnom text, prvsact numeric);
      INSERT INTO omnis_history.fprv VALUES (9,'35341','Proveedor de prueba',0), (10,'00010','Sin compras',0);
      CREATE TABLE omnis_history.finv (iseq bigint, icod text, idescr text);
      INSERT INTO omnis_history.finv VALUES (1,'01629163','Conector'), (2,'01102566','Cople');
      CREATE TABLE omnis_history.fdoc (dseq bigint, prvseq bigint, dnum text, dfecha text, dest int, dmulticia int);
      INSERT INTO omnis_history.fdoc VALUES
        (20,10,'RA09190','2025-01-25 12:30:00',0,1),
        (21,9,'RA09214','2025-02-08',0,1),
        (22,9,'RA09215','2025-02-09',0,1),
        (23,9,'MA00592','2025-02-28',0,1),
        (24,9,'RA09216','2025-02-10',0,2),
        (25,9,'RA09217','2025-02-11',1,1),
        (26,9,'RA09218','2025-02-12',0,1);
      CREATE TABLE omnis_history.faxinv (
        aiseq bigint, prvseq bigint, iseq bigint, dseq bigint, aimes int, aicantf numeric, aiprecio numeric, aipzas text
      );
      INSERT INTO omnis_history.faxinv VALUES
        (103,9,1,23,1,-1,145.55,''),
        (101,9,1,21,1,6,145.55,'2+4'),
        (100,9,1,20,1,3,145.55,''),
        (102,9,2,22,1,0,0,'1'),
        (104,9,1,24,1,99,99,''),
        (105,9,1,25,1,99,99,''),
        (106,9,1,20,2,99,99,''),
        (107,9,2,26,1,1,8,''),
        (108,9,2,26,1,1.125,8,'');
    `);

    const active = await api.get(`${products(9)}/purchased`).expect(200);
    expect(active.body.data.items).toEqual([
      { id: 102, productCode: '01102566', description: 'Cople', quantity: 2.125, amount: 17 },
      { id: 100, productCode: '01629163', description: 'Conector', quantity: 8, amount: 1164.4 },
    ]);

    const activePrice = { id: 100, productCode: '01629163', description: 'Conector', quantity: 3, price: 145.55, date: '2025-01-25' };
    const originalPrice = { ...activePrice, id: 101, quantity: 6, date: '2025-02-08' };
    const fractionalPrice = { id: 108, productCode: '01102566', description: 'Cople', quantity: 1.125, price: 8, date: '2025-02-12' };
    const pricesBefore = await api.get(`${products(9)}/price-history`).expect(200);
    expect(pricesBefore.body.data.items).toEqual([activePrice, originalPrice, fractionalPrice]);
    const grouped = `${products(9)}/price-history?view=grouped`;
    const fractionalGroup = {
      id: 108, productCode: '01102566', description: 'Cople', quantity: 1.125, price: 8,
      fromDate: '2025-02-12', toDate: '2025-02-12',
    };
    const connectorGroup = {
      id: 100, productCode: '01629163', description: 'Conector', quantity: 9, price: 145.55,
      fromDate: '2025-01-25', toDate: '2025-02-08',
    };
    const groupedBefore = await api.get(grouped).expect(200);
    expect(groupedBefore.body.data.items).toEqual([fractionalGroup, connectorGroup]);

    await db.exec(`
      CREATE SCHEMA tuvansa;
      CREATE TABLE tuvansa.purchase_reception_cancellations (
        company_id int, legacy_receipt_id bigint UNIQUE, historical_source jsonb
      );
      INSERT INTO tuvansa.purchase_reception_cancellations VALUES
        (1,20,'{"number":"RA09999"}'),
        (1,21,'{"number":"RA09214","supplierId":10}'),
        (1,99,'{"number":"MA00592"}');
    `);
    const cancelled = await api.get(`${products(9)}/purchased`).expect(200);
    expect(cancelled.body.data.summary).toEqual({ amount: 308.1 });
    expect(cancelled.body.data.items).toEqual([
      { id: 102, productCode: '01102566', description: 'Cople', quantity: 2.125, amount: 17 },
      { id: 100, productCode: '01629163', description: 'Conector', quantity: 2, amount: 291.1 },
    ]);

    const detail = await api.get(`${products(9)}/purchased-detail`).expect(200);
    expect(detail.body.data.items).toEqual([
      { id: 100, productCode: '01629163', description: 'Conector', quantity: 3, price: 145.55,
        document: 'RA09190', date: '2025-01-25', pieces: '' },
      { id: 101, productCode: '01629163', description: 'Conector', quantity: 0, price: 0,
        document: 'RA09214', date: '2025-02-08', pieces: '2+4' },
      { id: 102, productCode: '01102566', description: 'Cople', quantity: 0, price: 0,
        document: 'RA09215', date: '2025-02-09', pieces: '1' },
      { id: 103, productCode: '01629163', description: 'Conector', quantity: -1, price: 145.55,
        document: 'MA00592', date: '2025-02-28', pieces: '' },
      { id: 107, productCode: '01102566', description: 'Cople', quantity: 1, price: 8,
        document: 'RA09218', date: '2025-02-12', pieces: '' },
      { id: 108, productCode: '01102566', description: 'Cople', quantity: 1.125, price: 8,
        document: 'RA09218', date: '2025-02-12', pieces: '' },
    ]);

    const pricesAfter = await api.get(`${products(9)}/price-history`).expect(200);
    expect(pricesAfter.body.data.items).toEqual([activePrice, fractionalPrice]);
    const groupedAfter = await api.get(grouped).expect(200);
    expect(groupedAfter.body.data.items).toEqual([
      fractionalGroup, { ...connectorGroup, quantity: 3, toDate: '2025-01-25' },
    ]);

    await db.exec(`
      DELETE FROM tuvansa.purchase_reception_cancellations WHERE legacy_receipt_id=21;
      UPDATE omnis_history.faxinv SET aicantf=0, aiprecio=0 WHERE aiseq=101;
    `);
    const pricesNative = await api.get(`${products(9)}/price-history`).expect(200);
    expect(pricesNative.body.data.items).toEqual(pricesAfter.body.data.items);
    const groupedNative = await api.get(grouped).expect(200);
    expect(groupedNative.body.data.items).toEqual(groupedAfter.body.data.items);

    const empty = await api.get(`${products(10)}/purchased`).expect(200);
    expect(empty.body.data).toMatchObject({ items: [], summary: { amount: 0 } });
    const emptyDetail = await api.get(`${products(10)}/purchased-detail`).expect(200);
    expect(emptyDetail.body.data.items).toEqual([]);
    const emptyPrices = await api.get(`${products(10)}/price-history`).expect(200);
    expect(emptyPrices.body.data.items).toEqual([]);
    const emptyGrouped = await api.get(`${products(10)}/price-history?view=grouped`).expect(200);
    expect(emptyGrouped.body.data.items).toEqual([]);
    expect(mysql).not.toHaveBeenCalled();
  } finally {
    mysql.mockRestore();
    vi.mocked(connectPostgres).mockReset();
    await db.close();
  }
}, 15_000);

it('conserva los cortes y filtros de cada consulta anual al aplicar bajas del histórico', async () => {
  const db = new PGlite();
  const mysql = vi.spyOn(legacyMysqlPool, 'execute');
  vi.mocked(connectPostgres).mockResolvedValue({
    query: (sql, values) => db.query(sql, values),
    release() {},
  });
  const api = request(createApp((_req, _res, next) => next()));
  const annual = async (supplier: number, path: string) => {
    const response = await api.get(`/api/accounts-payable/suppliers/${supplier}/purchases/${path}`).expect(200);
    return response.body.data.items;
  };
  try {
    await db.exec(`
      CREATE SCHEMA omnis_history;
      CREATE TABLE omnis_history.fprv (prvseq bigint, prvcod text, prvnom text, prvsact numeric);
      INSERT INTO omnis_history.fprv VALUES (9,'35341','Proveedor de prueba',0), (10,'00010','Sin compras',0);
      CREATE TABLE omnis_history.finv (iseq bigint, icod text, idescr text);
      INSERT INTO omnis_history.finv VALUES (1,'01629163','Conector');
      CREATE TABLE omnis_history.fdoc (
        dseq bigint, prvseq bigint, dnum text, dfecha text, dest int, dmulticia int,
        desfact int, dbruto numeric, ddesc numeric
      );
      INSERT INTO omnis_history.fdoc VALUES
        (20,9,'RA09000','2024-12-31 23:59:59',0,1,2,20,2),
        (21,9,'RA09190','2025-01-31 23:59:59',0,1,2,100,15),
        (22,9,'RA09214','2025-02-01 00:00:00',0,1,2,900,26.70),
        (23,9,'MA00592','2025-02-28 23:59:59',0,1,2,-40,-5),
        (24,9,'RA09215','2025-03-01 00:00:00',0,2,2,240,10),
        (25,9,'RA09216','2025-02-28',0,1,3,85,0),
        (26,9,'RA09217','2025-02-28',1,1,2,999,0),
        (27,9,'RA09218','2025-02-28',0,1,2,15,0);
      CREATE TABLE omnis_history.faxinv (aiseq bigint, prvseq bigint, iseq bigint, dseq bigint, aimes int, aicantf numeric);
      INSERT INTO omnis_history.faxinv VALUES
        (100,9,1,20,1,2),(101,9,1,21,1,3),(102,9,1,22,1,6),(103,9,1,23,1,-2),
        (104,9,1,24,1,4),(105,9,1,25,1,5),(106,9,1,26,1,99),(107,9,1,27,2,99);
    `);
    const before = await annual(9, 'annual');
    const summaryBefore = await annual(9, 'annual-summary');
    expect(before).toMatchObject([
      { productCode: '01629163', year: 2024, december: 2, total: 2 },
      { productCode: '01629163', year: 2025, january: 3, february: 9, march: 4, total: 16 },
    ]);
    expect(summaryBefore).toMatchObject([
      { year: 2024, december: 18, total: 18 },
      { year: 2025, january: 85, february: 853.30, march: 230, total: 1168.30 },
    ]);

    await db.exec(`
      CREATE SCHEMA tuvansa;
      CREATE TABLE tuvansa.purchase_reception_cancellations (
        company_id int, legacy_receipt_id bigint, historical_source jsonb
      );
      INSERT INTO tuvansa.purchase_reception_cancellations VALUES
        (1,22,'{"number":"RA09214"}'),(1,21,'{"number":"RA09999"}'),
        (1,80,'{"number":"MA00592"}'),(1,24,'{"number":"RA09215"}');
    `);
    const cancelled = await annual(9, 'annual');
    const summary = await annual(9, 'annual-summary');
    expect(cancelled).toEqual([before[0], { ...before[1], february: 3, total: 10 }]);
    expect(summary).toEqual([summaryBefore[0], { ...summaryBefore[1], february: -20, total: 295 }]);

    await db.exec(`
      DELETE FROM tuvansa.purchase_reception_cancellations WHERE legacy_receipt_id = 22;
      UPDATE omnis_history.faxinv SET aicantf = 0 WHERE dseq = 22;
      UPDATE omnis_history.fdoc SET dbruto = 0, ddesc = 0 WHERE dseq = 22;
    `);
    expect(await annual(9, 'annual')).toEqual(cancelled);
    expect(await annual(9, 'annual-summary')).toEqual(summary);
    expect(await annual(10, 'annual')).toEqual([]);
    expect(await annual(10, 'annual-summary')).toEqual([]);
    expect(mysql).not.toHaveBeenCalled();
  } finally {
    mysql.mockRestore();
    vi.mocked(connectPostgres).mockReset();
    await db.close();
  }
}, 15_000);
