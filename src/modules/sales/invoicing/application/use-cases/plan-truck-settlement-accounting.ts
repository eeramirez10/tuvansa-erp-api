import type { TruckSettlementAccountingSource } from '../../domain/truck-settlement-accounting.js';
import type { TruckSettlementPostingPreview } from '../../domain/truck-settlement-posting.js';

type Document = TruckSettlementPostingPreview['documents'][number];
type Product = TruckSettlementAccountingSource['products'][number];
type AccountDocument = Omit<Document, 'lines'> & {
  lines: Array<Document['lines'][number] & { product: Product }>;
  total: number;
  credit: number;
};

export interface TruckSettlementAccountingPlan {
  origin: TruckSettlementAccountingSource;
  documentType: string;
  documents: AccountDocument[];
  commissions: Array<TruckSettlementPostingPreview['payees'][number] & {
    supplierId: number;
    movement: string;
    amount: number;
  }>;
}

const money = (value: number) => Number(value.toFixed(2));
const integer = (value: number) => Math.sign(value) * Math.round(Math.abs(value));

export function planTruckSettlementAccounting(
  preview: TruckSettlementPostingPreview,
  source: TruckSettlementAccountingSource,
): { reason: string; plan: null } | { reason: null; plan: TruckSettlementAccountingPlan } {
  const stop = (reason: string) => ({ reason, plan: null });
  if (!source.customerExists || !source.customerCode) return stop('El folio requiere un cliente registrado.');
  if (source.currency !== 1 || source.exchangeRate !== 1) return stop('La liquidación web está disponible para folios en pesos.');
  if (!source.warehouseStock) return stop('La liquidación web requiere el control de existencias por almacén.');
  if (!source.childType) return stop('Falta el tipo de documento que usa el primer carácter del folio.');
  if (source.hasPayableDocuments || preview.documents.some((doc) => doc.exists)) {
    return stop('Ya existen documentos de devolución o comisión para este folio.');
  }
  const missingType = preview.documents.find((doc) => !doc.movementTypes.length);
  if (missingType) return stop(`Falta el tipo de movimiento ${missingType.movement}.`);
  if (preview.documents.some((doc) => !doc.warehouse || doc.number.length > 15)) {
    return stop('El folio de origen o su almacén no permite generar los documentos derivados.');
  }
  const payees = preview.payees.map((payee) => ({ ...payee, supplierId: source.suppliers[payee.role] }));
  if (payees.some(({ supplierId, code }) => !supplierId || !code)) {
    return stop('Asigna proveedores registrados al chofer y a los ayudantes del folio.');
  }
  if (new Set(payees.map(({ supplierId }) => supplierId)).size !== payees.length) {
    return stop('Cada puesto necesita un proveedor distinto para guardar sus documentos con el mismo folio.');
  }
  if (payees.some(({ nominalAmount }) => nominalAmount === null)) return stop('Calcula el bono antes de confirmar.');

  const catalog = new Map(source.products.map((product) => [product.code, product]));
  const lines = preview.documents.flatMap((doc) => doc.lines);
  const unsupported = lines.find((line) => {
    const product = catalog.get(line.code);
    return !product || product.usesLayers || product.service;
  });
  if (unsupported) return stop(`La devolución de ${unsupported.code} requiere un tratamiento de inventario distinto.`);

  const { childType } = source;
  const documents = preview.documents.map((doc) => {
    let subtotal = 0;
    let tax = 0;
    const lines = doc.lines.map((line) => {
      const product = catalog.get(line.code)!;
      const extension = -line.quantity * line.price;
      // EFACT#23/110–112 keep a Long integer subtotal and a two-decimal VAT accumulator.
      subtotal = integer(subtotal + extension);
      if (product.taxCategory === 0) tax = money(tax + extension * childType.vat / 100);
      return { ...line, product };
    });
    const total = money(subtotal + tax);
    return { ...doc, lines, total, credit: money(-total * doc.movementTypes[0]!.effect) };
  });

  // The last return leaves CC active in FTIPMV when EFACT#23/115 calls MBASE/34.
  const lastReturn = documents.at(-1)!;
  const effect = lastReturn.movementTypes[0]!.effect;
  const commissions = payees.map((payee) => ({
    ...payee, movement: lastReturn.movement, amount: money((payee.nominalAmount ?? 0) * effect),
  }));
  return { reason: null, plan: { origin: source, documentType: childType.code, documents, commissions } };
}
