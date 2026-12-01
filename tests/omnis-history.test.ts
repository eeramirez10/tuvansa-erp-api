import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import type { PostgresClient } from '../src/shared/infrastructure/database/postgres-pool.js';
import { archiveFiscalXml, fiscalUuid } from '../src/shared/infrastructure/datasources/omnis-history/archive-fiscal-xml.js';
import { assertHistoryCollisions } from '../src/shared/infrastructure/datasources/omnis-history/history-collisions.js';

const uuid = '5623c231-0e27-4200-ba29-707922a690eb';

const stamped = (id = uuid) => Buffer.from(
  '<c:Comprobante xmlns:c="http://www.sat.gob.mx/cfd/4" xmlns:d="http://www.sat.gob.mx/TimbreFiscalDigital">' +
  '<c:Complemento><d:TimbreFiscalDigital UUID="' + id + '"/></c:Complemento></c:Comprobante>',
);

const queryClient = (db: PGlite): PostgresClient => ({
  query: (sql, values) => db.query(sql, values),
  release: () => {},
});

describe('Histórico OMNIS en PostgreSQL', () => {
  it('conserva una edición de un pedido histórico y detiene folios nuevos en colisión', async () => {
    const db = new PGlite();
    try {
      await db.exec(`
        CREATE SCHEMA omnis_history_incoming;
        CREATE SCHEMA tuvansa;
        CREATE TABLE omnis_history_incoming.fpenc (peseq int PRIMARY KEY, penum text);
        CREATE TABLE tuvansa.orders (id bigint PRIMARY KEY, legacy_id bigint, number text);
        INSERT INTO omnis_history_incoming.fpenc VALUES (42, 'P000042 '), (43, 'P000043');
        INSERT INTO tuvansa.orders VALUES (42, 42, 'P000042'), (5000000043, NULL, 'P000044');
      `);
      await expect(assertHistoryCollisions(queryClient(db))).resolves.toBeUndefined();
      await db.query("UPDATE tuvansa.orders SET number='p000043' WHERE legacy_id IS NULL");
      await expect(assertHistoryCollisions(queryClient(db))).rejects.toThrow('Colisión con operaciones web en: orders');
      expect((await db.query('SELECT id FROM tuvansa.orders ORDER BY id')).rows).toHaveLength(2);
    } finally {
      await db.close();
    }
  });

  it('enlaza por el UUID del timbre, conserva los bytes y permite volver a importar', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tuvansa-history-test-'));
    const file = join(dir, 'folio-legado.xml');
    const db = new PGlite();
    try {
      await db.exec(`
        CREATE SCHEMA omnis_history;
        CREATE TABLE omnis_history.fdoc (dcfdiuuid text, dmulticia int);
        CREATE TABLE omnis_history.fxml (xmluuid text, xmlmcia int);
        INSERT INTO omnis_history.fxml VALUES ('${uuid.toUpperCase()}', 1);
      `);
      await writeFile(file, stamped());
      await expect(archiveFiscalXml(queryClient(db), dir)).resolves.toMatchObject({ linked: 1, inserted: 1 });
      await expect(archiveFiscalXml(queryClient(db), dir)).resolves.toMatchObject({ linked: 1, inserted: 0 });
      const { rows: [row] } = await db.query<{ xml: Uint8Array }>('SELECT xml FROM tuvansa.omnis_fiscal_xml');
      expect(Buffer.from(row!.xml)).toEqual(stamped());
      await writeFile(file, Buffer.concat([stamped(), Buffer.from('\n')]));
      await expect(archiveFiscalXml(queryClient(db), dir)).resolves.toMatchObject({ inserted: 1, variantUuids: 1 });
    } finally {
      await db.close();
      await unlink(file).catch(() => {});
      await rmdir(dir);
    }
  });

  it('exige un timbre con espacio de nombres y rechaza declaraciones DOCTYPE', () => {
    expect(fiscalUuid(stamped(uuid.toUpperCase()))).toBe(uuid);
    expect(fiscalUuid(Buffer.from('<TimbreFiscalDigital UUID="' + uuid + '"/>'))).toBeNull();
    expect(fiscalUuid(Buffer.concat([Buffer.from('<!DOCTYPE c:Comprobante>'), stamped()]))).toBeNull();
  });
});
