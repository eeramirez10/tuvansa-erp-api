import type { InvoiceTransferReceipt } from './invoice-transfer.js';

export interface InvoiceLine {
  id: number;
  productId: number;
  productCode: string;
  description: string;
  quantity: number;
  fulfilledQuantity: number;
  unit: string;
  price: number;
  grossPrice: number;
  discount: number;
  amount: number;
  branch: number;
  agent: string;
  pieces: number | string;
  page: number;
  factor: number;
  cost: number;
  package: string;
  sku: string;
  family: string;
  inventoryLayer?: {
    id: number;
    warehouse: string;
    date: string | null;
    lot: string;
    customsEntry: string;
    customsOffice: string;
    number: string;
    expiresAt: string | null;
  };
}

export interface InvoiceProps {
  id: number;
  number: string;
  orderNumber: string;
  customerOrderNumber: string;
  customer: { id: number; code: string; name: string; billedName: string };
  movementType: string;
  status: string;
  canceled: boolean;
  cancellationAvailable?: boolean;
  cancellation?: { id: number; date: string; reason: string; regeneratedOrder: boolean };
  transfer?: InvoiceTransferReceipt;
  dates: {
    issuedAt: string | null;
    dueAt: string | null;
    paidAt: string | null;
    deliveryNoteAt: string | null;
  };
  delayDays: number;
  attention: string;
  attentionCode: string;
  branch: number;
  department: string;
  route: number;
  pieces: number;
  warehouse: string;
  currency: { id: number; name: string; exchangeRate: number };
  initial: boolean;
  cfdStatus: string;
  folio: string;
  deliveryNote: string;
  warehouseSeal: string;
  discountPercentages: number[];
  totals: {
    quantity: number;
    fulfilledQuantity: number;
    subtotal: number;
    discount: number;
    freight: number;
    insurance: number;
    other: number;
    exciseTax: number;
    tax: number;
    total: number;
    paid: number;
    balance: number;
  };
  lines: InvoiceLine[];
}

export const salesRemissionIdStart = 7100000000000;
export const salesRemissionIdEnd = salesRemissionIdStart + 99999998;

export function isLocalSalesRemissionId(id: number) {
  return id >= salesRemissionIdStart && id <= salesRemissionIdEnd;
}

export function invoiceFolioParts(number: string) {
  const match = /^(FEW|[A-Z]{1,2})([0-9]+)$/.exec(number);
  return match ? { series: match[1]!, folio: match[2]! } : null;
}

export class Invoice {
  private constructor(private readonly props: InvoiceProps) {}

  static create(props: InvoiceProps): Invoice {
    return new Invoice(props);
  }

  toPrimitives(): InvoiceProps {
    return structuredClone(this.props);
  }
}
