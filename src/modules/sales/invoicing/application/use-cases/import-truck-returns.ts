import { ApplicationError } from '../../../../../shared/domain/errors/application-error.js';

type ProductCodes = (identifiers: string[]) => Promise<ReadonlyMap<string, string>>;
type TruckReturn = { code: string; type: string; quantity: number; previousReturns: number };

// German EFACT#23/405, /407 and /408 read the first field on each record,
// retain the current type and quantity, then group by canonical code and type.
export async function importTruckReturns(content: string, productCodes: ProductCodes): Promise<TruckReturn[]> {
  const records: Array<{ identifier: string; type: string; quantity: number }> = [];
  let type = '';
  let quantity = 0;
  for (const [index, line] of content.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/).entries()) {
    const field = line.split('\t', 1)[0]!.trim();
    if (!field) continue;
    if (field.length === 1) {
      type = field;
      continue;
    }
    const separator = field.indexOf(',');
    const identifier = (separator < 0 ? field : field.slice(0, separator)).trim();
    if (separator >= 0) {
      const rawQuantity = field.slice(separator + 1).trim();
      quantity = Number(rawQuantity);
      if (!/^[+-]?\d+$/.test(rawQuantity) || !Number.isSafeInteger(quantity)) {
        throw invalidLine(index + 1);
      }
    }
    if (!identifier || identifier.length > 100 || identifier.includes('\0')) throw invalidLine(index + 1);
    records.push({ identifier, type, quantity: quantity || 1 });
  }

  const identifiers = [...new Set(records.map(({ identifier }) => identifier.toUpperCase()))];
  const catalog = await productCodes(identifiers);
  const totals = new Map<string, TruckReturn>();
  for (const record of records) {
    const code = catalog.get(record.identifier.toUpperCase()) ?? record.identifier;
    const key = JSON.stringify([record.type, code]);
    const quantity = (totals.get(key)?.quantity ?? 0) + record.quantity;
    if (!Number.isSafeInteger(quantity)) {
      throw new ApplicationError('La cantidad agrupada está fuera del intervalo permitido.', 'TRUCK_RETURN_QUANTITY_INVALID', 422);
    }
    totals.set(key, { code, type: record.type, quantity, previousReturns: 0 });
  }
  return [...totals.values()].sort((left, right) => left.type.localeCompare(right.type) || left.code.localeCompare(right.code));
}

function invalidLine(line: number) {
  return new ApplicationError(`La línea ${line} del archivo de devoluciones no es válida.`, 'TRUCK_RETURN_FILE_INVALID', 422);
}
