import 'dotenv/config';
import { randomInt } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  FacturamaSandbox, FacturamaSandboxError, facturamaIncome, facturamaSandboxIssuerRfc, type FacturamaIncome,
} from '../modules/sales/invoicing/infrastructure/services/facturama-sandbox.js';

const directory = join('captures', 'facturama-sandbox');
const receiverRfc = 'URE180429TM6';
const formatDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Mexico_City', dateStyle: 'short', timeStyle: 'medium',
});
const usage = 'Uso: pnpm facturama:sandbox check | prepare <prueba> | issue <prueba> | status <prueba> | cancel <prueba> | csd <archivo.cer> <archivo.key>';

function demoInvoice(): FacturamaIncome {
  const now = new Date();
  return {
    NameId: '1', CfdiType: 'I', Currency: 'MXN', Date: formatDate.format(now).replace(' ', 'T'),
    Folio: String(now.getTime()) + String(randomInt(100_000, 1_000_000)), Serie: 'QA', ExpeditionPlace: '42501', Exportation: '01',
    PaymentMethod: 'PUE', PaymentForm: '03',
    Issuer: { Rfc: facturamaSandboxIssuerRfc, Name: 'ESCUELA KEMPER URGATE', FiscalRegime: '601' },
    Receiver: {
      Rfc: receiverRfc, CfdiUse: 'G01', Name: 'UNIVERSIDAD ROBOTICA ESPAÑOLA', FiscalRegime: '601', TaxZipCode: '86991',
    },
    Items: [{
      ProductCode: '81112100', Description: 'Servicio de internet de prueba', UnitCode: 'E48',
      Quantity: 1, UnitPrice: 100, Subtotal: 100, TaxObject: '02',
      Taxes: [{ Name: 'IVA', Rate: 0.16, Base: 100, Total: 16, IsRetention: false }], Total: 116,
    }],
  };
}

const getErrorCode = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code;

async function readDemo(path: string) {
  const content = await readFile(path, 'utf8').catch((error: unknown) => {
    if (getErrorCode(error) === 'ENOENT') throw new Error('Primero prepara la prueba con el comando prepare.');
    throw error;
  });
  const parsed = facturamaIncome.safeParse(JSON.parse(content));
  if (!parsed.success || parsed.data.Receiver.Rfc !== receiverRfc || parsed.data.Serie !== 'QA') {
    throw new Error('El archivo no corresponde a un CFDI de la prueba local.');
  }
  return parsed.data;
}

async function run(args: string[]) {
  const [command, name, keyPath] = args;
  if (command === undefined || command === '--help') {
    console.log(usage);
    return;
  }
  if (command === 'check' && args.length === 1) {
    await client().checkCredentials();
    console.log('La cuenta respondió en el sandbox de Facturama.');
    return;
  }
  if (command === 'csd' && args.length === 3 && name && keyPath) {
    const sandbox = client();
    const password = process.env.FACTURAMA_SANDBOX_CSD_PASSWORD;
    if (!password) throw new Error('Configura FACTURAMA_SANDBOX_CSD_PASSWORD con la contraseña del CSD de prueba.');
    const [cert, key] = await Promise.all([readFile(name), readFile(keyPath)]);
    const created = await sandbox.registerTestCsd(cert, key, password);
    console.log(created ? 'CSD de prueba registrado en el sandbox.' : 'El emisor de prueba ya tiene un CSD registrado.');
    return;
  }
  if (args.length !== 2 || !name || !/^[a-z0-9][a-z0-9-]{0,49}$/.test(name)
    || !['prepare', 'issue', 'status', 'cancel'].includes(command)) throw new Error(usage);
  const path = join(directory, name + '.json');
  if (command === 'prepare') {
    await mkdir(directory, { recursive: true });
    const data = demoInvoice();
    await writeFile(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 }).catch((error: unknown) => {
      if (getErrorCode(error) !== 'EEXIST') throw error;
    });
    const { Folio, Date } = await readDemo(path);
    console.log(JSON.stringify({ prueba: path, folio: Folio, fecha: Date }));
    return;
  }
  const input = await readDemo(path);
  const sandbox = client();
  if (command === 'issue') {
    const { id, uuid, xml, status, certifierRfc, recovered } = await sandbox.issue(input);
    const file = join(directory, name + '.xml');
    await writeFile(file, xml, { mode: 0o600 });
    console.log(JSON.stringify({ id, uuid, status, certificador: certifierRfc, recuperado: recovered, xml: file }));
  } else if (command === 'status') {
    const result = await sandbox.lookup(input);
    console.log(JSON.stringify(result
      ? { id: result.id, uuid: result.uuid, status: result.status }
      : { folio: input.Folio, status: 'no encontrado' }));
  } else {
    const { uuid, status, acknowledgment } = await sandbox.cancel(input);
    const file = acknowledgment ? join(directory, name + '.acuse.' + acknowledgment.format) : null;
    if (file && acknowledgment) await writeFile(file, acknowledgment.bytes, { mode: 0o600 });
    console.log(JSON.stringify({ uuid, status, acuse: file, uuidVerificadoEnAcuse: acknowledgment?.uuidMatches ?? null }));
  }
}

function client() {
  return new FacturamaSandbox(process.env.FACTURAMA_SANDBOX_USER?.trim() ?? '', process.env.FACTURAMA_SANDBOX_PASSWORD ?? '');
}

try {
  await run(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Falló la prueba de Facturama.');
  if (error instanceof FacturamaSandboxError && error.uncertain) {
    console.error('Consulta status para el mismo nombre de prueba antes de repetir la operación.');
  }
  process.exitCode = 1;
}
