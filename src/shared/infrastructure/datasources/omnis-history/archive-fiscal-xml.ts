import { createHash } from 'node:crypto';
import { opendir, readFile, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { SaxesParser } from 'saxes';
import type { PostgresClient } from '../../database/postgres-pool.js';

const cfdiNamespaces = new Set(['http://www.sat.gob.mx/cfd/3', 'http://www.sat.gob.mx/cfd/4']);
const stampNamespace = 'http://www.sat.gob.mx/TimbreFiscalDigital';
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const maximumFileSize = 32 * 1024 * 1024;

export function fiscalUuid(bytes: Buffer): string | null {
  let encoding = 'utf-8';
  if (bytes[0] === 255 && bytes[1] === 254) encoding = 'utf-16le';
  if (bytes[0] === 254 && bytes[1] === 255) encoding = 'utf-16be';
  const parser = new SaxesParser({ xmlns: true });
  let validRoot = false;
  let depth = 0;
  let complementDepth = 0;
  let uuid: string | null = null;
  parser.on('doctype', () => { throw new Error('DOCTYPE fiscal no permitido.'); });
  parser.on('opentag', (tag) => {
    depth++;
    if (depth === 1) validRoot = tag.local === 'Comprobante' && cfdiNamespaces.has(tag.uri);
    if (!validRoot) return;
    if (depth === 2 && tag.local === 'Complemento' && cfdiNamespaces.has(tag.uri)) complementDepth = depth;
    if (depth === complementDepth + 1 && complementDepth && tag.uri === stampNamespace && tag.local === 'TimbreFiscalDigital') {
      const next = tag.attributes.UUID?.value;
      if (uuid || !next || !uuidPattern.test(next)) throw new Error('Se esperaba un único UUID en el timbre fiscal.');
      uuid = next.toLowerCase();
    }
  });
  parser.on('closetag', () => {
    if (depth === complementDepth) complementDepth = 0;
    depth--;
  });
  try {
    parser.write(new TextDecoder(encoding, { fatal: true }).decode(bytes)).close();
    return uuid;
  } catch {
    return null;
  }
}

async function* xmlPaths(folder: string): AsyncGenerator<string> {
  const directory = await opendir(folder);
  for await (const entry of directory) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) yield* xmlPaths(path);
    if (entry.isFile() && extname(entry.name).toLowerCase() === '.xml') yield path;
  }
}

export async function archiveFiscalXml(client: PostgresClient, directory: string) {
  await client.query('BEGIN');
  try {
    await client.query('SELECT pg_advisory_xact_lock(715008)');
    const { rows } = await client.query<{ uuid: string }>(
      `SELECT lower(trim(dcfdiuuid)) AS uuid FROM omnis_history.fdoc WHERE dmulticia=1 AND trim(dcfdiuuid)<>''
       UNION SELECT lower(trim(xmluuid)) AS uuid FROM omnis_history.fxml WHERE xmlmcia IN (0,1) AND trim(xmluuid)<>''`,
    );
    const known = new Set(rows.map(({ uuid }) => uuid));
    await client.query('CREATE SCHEMA IF NOT EXISTS tuvansa');
    await client.query(`CREATE TABLE IF NOT EXISTS tuvansa.omnis_fiscal_xml (
      uuid uuid NOT NULL, xml bytea NOT NULL, sha256 text NOT NULL CHECK (length(sha256)=64),
      imported_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(uuid, sha256)
    )`);
    let inserted = 0;
    let linked = 0;
    let malformed = 0;
    let unmatched = 0;
    for await (const path of xmlPaths(directory)) {
      if ((await stat(path)).size > maximumFileSize) { malformed++; continue; }
      const xml = await readFile(path);
      const uuid = fiscalUuid(xml);
      if (!uuid) { malformed++; continue; }
      if (!known.has(uuid)) { unmatched++; continue; }
      const sha256 = createHash('sha256').update(xml).digest('hex');
      const { rows: added } = await client.query(
        'INSERT INTO tuvansa.omnis_fiscal_xml(uuid, xml, sha256) VALUES ($1,$2,$3) ON CONFLICT (uuid, sha256) DO NOTHING RETURNING uuid',
        [uuid, xml, sha256],
      );
      if (added.length) inserted++;
      linked++;
    }
    const { rows: [variants] } = await client.query<{ count: string }>(
      'SELECT count(*) AS count FROM (SELECT uuid FROM tuvansa.omnis_fiscal_xml GROUP BY uuid HAVING count(*)>1) AS variants',
    );
    await client.query('COMMIT');
    return { linked, inserted, malformed, unmatched, variantUuids: Number(variants?.count ?? 0) };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}
