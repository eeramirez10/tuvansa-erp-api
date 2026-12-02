import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { readSalesSeriesCollisions } from '../src/modules/sales/orders/infrastructure/datasources/sales-series-collisions.js';
import { readOmnisSeries, validateOmnisSeries } from '../src/modules/general-data/movement-types/infrastructure/datasources/mysql-omnis-series.js';

const { connect } = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock('../src/config/env.js', () => ({ env: { ERP_HISTORY_SOURCE: 'postgres' } }));
vi.mock('../src/shared/infrastructure/database/postgres-pool.js', () => ({
  connectPostgres: connect,
  postgresConfigured: () => true,
}));

const database = new PGlite();

beforeAll(async () => {
  connect.mockImplementation(async () => ({
    query: database.query.bind(database),
    release() {},
  }));
  await database.exec(`
    CREATE SCHEMA tuvansa;
    CREATE SCHEMA omnis_history;
    CREATE TABLE tuvansa.orders (
      id bigint PRIMARY KEY, legacy_id bigint, number text, deleted_at timestamptz
    );
    CREATE TABLE tuvansa.sales_remissions (id bigint PRIMARY KEY, order_id bigint, number text);
    CREATE TABLE tuvansa.sales_ticket_conversions (remission_id bigint PRIMARY KEY, number text);
    CREATE TABLE omnis_history.fpenc (peseq numeric, penum text, pemulticia numeric, pefecha text);
    CREATE TABLE omnis_history.fdoc (dnum text);
    CREATE TABLE omnis_history.ftipmv (tiseq numeric, ticla text, timulticia numeric, timodulo numeric, tinum numeric, ticeros numeric);
    INSERT INTO omnis_history.ftipmv VALUES (1, 'FE', 1, 4, 1, 0);
    INSERT INTO omnis_history.fdoc VALUES ('FE47840'), ('FE043828'), ('FE0086197');
    INSERT INTO tuvansa.orders VALUES
      (5000000000, NULL, 'P000011', '2026-12-02'),
      (5000000001, NULL, 'P000013', NULL),
      (102, 102, 'P000012', NULL);
    INSERT INTO tuvansa.sales_remissions VALUES (7100000000000, 5000000000, 'FAW00000003');
    INSERT INTO tuvansa.sales_ticket_conversions VALUES (7100000000000, 'FEW00000010');
    INSERT INTO omnis_history.fpenc VALUES
      (101, 'P000011', 1, '2025-03-04'),
      (102, 'P000012', 1, '2025-03-05');
  `);
});

afterAll(() => database.close());

it('reports a re-used sales folio even after web cancellation and includes linked documents', async () => {
  await expect(readSalesSeriesCollisions('P')).resolves.toEqual([{
    folio: 'P000011', webId: '5000000000', webBaja: true,
    omnisId: 101, omnisMulticia: 1, omnisFecha: '2025-03-04',
    remisiones: 'FAW00000003', facturas: 'FEW00000010',
  }]);
});

it('reads the greatest numeric billing suffix and recovers the native width when the catalog stores zero', async () => {
  const native = await readOmnisSeries('billing', 'FE');
  expect(native).toMatchObject({ historicalFolio: 'FE0086197', width: 9, lastNumber: 86197 });
  expect(validateOmnisSeries('billing', native, 86197)).toBe(86197);
  expect(() => validateOmnisSeries('billing', native, 47840)).toThrow(/difiere/);
});
