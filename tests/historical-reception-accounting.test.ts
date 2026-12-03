import { PGlite } from '@electric-sql/pglite';
import { expect, it, vi } from 'vitest';
import type { PurchaseReceptionProps } from '../src/modules/purchasing/purchase-receptions/domain/entities/purchase-reception.js';
import { readHistoricalReceptionAccounting } from '../src/modules/purchasing/purchase-receptions/infrastructure/datasources/mysql-historical-reception-accounting.js';
import { connectPostgres } from '../src/shared/infrastructure/database/postgres-pool.js';

vi.mock('../src/config/env.js', () => ({ env: { ERP_HISTORY_SOURCE: 'postgres' } }));
vi.mock('../src/shared/infrastructure/database/postgres-pool.js', () => ({ connectPostgres: vi.fn() }));

it('reconstruye el cargo y la póliza RA con los tipos del histórico PostgreSQL', async () => {
  const db = new PGlite();
  // PGlite ofrece una sola sesión. Cada préstamo mantiene su propio BEGIN y COMMIT.
  let available = Promise.resolve();
  vi.mocked(connectPostgres).mockImplementation(async () => {
    const previous = available;
    let release!: () => void;
    available = new Promise<void>(resolve => { release = resolve; });
    await previous;
    return { query: (sql, values) => db.query(sql, values), release };
  });
  const receipt = {
    id: 17, number: 'RA0017', supplier: { id: 9 }, orderNumber: 'OA001',
    dates: { receivedAt: '2025-02-01', dueAt: '2025-02-15' }, lines: [{ id: 37 }],
    totals: { total: 58, balance: 58, tax: 8, exciseTax: 0, freight: 0, insurance: 0, other: 0 },
    discountPercentages: [0, 0, 0],
  } as PurchaseReceptionProps;
  try {
    await db.exec(`
      CREATE SCHEMA omnis_history;
      SET search_path TO omnis_history;
      CREATE TABLE fdoc (
        dseq numeric, dmulticia numeric, ditipmv text, dnum text, dfecha text, dvence text, dcant numeric,
        dcantf numeric, dmoneda numeric, dtipoc numeric, prvseq numeric, diva numeric, dporciva numeric,
        divaret numeric, disrret numeric
      );
      CREATE TABLE fcia (
        ciaseq numeric, ciaalias text, ciapolizacont text, ciaplugs text, ciacomporta text,
        ciactaivac text, ciactaivac2 text, ciatasaiva numeric
      );
      CREATE TABLE ftipmv (ticla text, timulticia numeric, ticonta numeric, ticuenta text);
      CREATE TABLE fprv (prvseq numeric, prvcta text);
      CREATE TABLE fax (
        aseq numeric, dseq numeric, atipmv text, prvseq numeric, acant numeric, afecha text,
        arefpag text, atipoc numeric, apoliza text, baseq numeric, abcod text
      );
      CREATE TABLE fpoliza (poseq numeric, ponum text, pocia numeric, pofecha text, poaplicada numeric, poest numeric, pofamilia text);
      CREATE TABLE fbanmov (
        baseq numeric, poseq numeric, bseq numeric, batip text, prvseq numeric, badnum text,
        batipoc numeric, baimpor numeric, baimporneg numeric, bacencos numeric, baok text, baoktransito text
      );
      CREATE TABLE fbenc (
        bseq numeric, bcod text, btipo numeric, bmovs numeric, bmoneda numeric, bcia numeric, bmulticia numeric, bnopoliza numeric
      );
      CREATE TABLE faxinv (aiseq numeric, dseq numeric, iseq numeric, aitipmv text, aicantf numeric, aiprecio numeric, aidescto numeric);
      CREATE TABLE finv (iseq numeric, icta text, ictadev text, iporcaranc numeric);
      INSERT INTO fdoc VALUES (17,1,'RA','RA0017','2025-02-01','2025-02-15',58,58,1,1,9,8,16,0,0);
      INSERT INTO fcia VALUES (1,'TUVANSA','3','000X',repeat('0',77)||'1','1119','1120',16);
      INSERT INTO ftipmv VALUES ('RA',1,0,'');
      INSERT INTO fprv VALUES (9,'2005');
      INSERT INTO fax VALUES (1,17,'RA',9,58,'2025-02-01','OA001',1,'312502-0001',0,'');
      INSERT INTO fpoliza VALUES (21,'312502-0001',1,'2025-02-01',1,0,'COMPRAS');
      INSERT INTO fbenc VALUES (1,'1150',2,1,1,1,0,0),(2,'1119',2,1,1,1,0,0),(3,'2005',2,1,1,1,0,0);
      INSERT INTO fbanmov VALUES
        (1,21,1,'RA',9,'',1,50,0,8,'',''),(2,21,2,'RA',9,'',1,8,0,0,'',''),(3,21,3,'RA',9,'RA0017',1,0,58,0,'','');
      INSERT INTO faxinv VALUES (37,17,7,'RA',5,10,0);
      INSERT INTO finv VALUES (7,'1150','',0);
      RESET search_path;
    `);
    await expect(readHistoricalReceptionAccounting(receipt)).resolves.toEqual({
      reason: null,
      payable: { amount: 58, currencyId: 1, exchangeRate: 1, dueAt: '2025-02-15' },
      accounting: { type: '3', number: '312502-0001', lines: [
        { account: '1150', department: '8', debit: 50, credit: 0 },
        { account: '1119', department: '', debit: 8, credit: 0 },
        { account: '2005', department: '', debit: 0, credit: 58 },
      ] },
    });
    await db.exec('UPDATE omnis_history.finv SET iporcaranc=NULL WHERE iseq=7');
    await expect(readHistoricalReceptionAccounting(receipt)).resolves.toEqual({
      reason: 'La recepción contiene partidas con una cuenta o un costo de inventario no verificable.',
      payable: null,
      accounting: null,
    });
  } finally {
    vi.mocked(connectPostgres).mockReset();
    await db.close();
  }
}, 15_000);
