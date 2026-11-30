import type { OrderAuthorizationActor } from '../datasources/order-authorization-access.js';

export type OrderDocumentKind = 'order' | 'quote' | 'unknown';

export interface OrderLine {
  id: number;
  productId: number;
  productCode: string;
  description: string;
  ordered: number;
  fulfilled: number;
  remaining: number;
  unit: string;
  assigned: number;
  branch: number;
  price: number;
  sourcePrice?: number;
  sourceCurrencyId?: 1 | 2;
  classCode: string;
  currencyId: number;
  piecesAssignment: string;
  discount: number;
  publicPrice: number;
  sku: string;
  color: string;
  size: string;
}

export interface OrderProps {
  webSalesPilot?: true;
  webSalesActivity?: OrderAuthorizationActor & { operation: 'save' | 'convert'; revision: number };
  storage?: { source: 'postgres'; legacyId: number | null; revision: number };
  id: number;
  number: string;
  companyId?: number;
  movementType?: string;
  customerOrderNumber: string;
  customer: { id: number; code: string; name: string };
  documentKind: OrderDocumentKind;
  status: string;
  fulfilledAmount: number;
  branch: number;
  department: string;
  dates: { orderedAt: string | null; from: string | null; dueAt: string | null };
  attention: string;
  termsDays: number;
  authorization: string;
  authorizedBy?: number;
  authorizedByWebUserId?: string;
  authorizedByName?: string;
  authorizationChange?: OrderAuthorizationActor & { changedAt: string; revision: number };
  initial: boolean;
  warehouse: string;
  currencyId: number;
  exchangeRate: number;
  minimumFulfillmentPercentage: number;
  observations: string;
  captureDetails?: {
    boxes: number;
    collectionCurrency: 'DOLARES' | 'PESOS';
    orderDiscounts?: [number, number, number, number];
    commission: number;
    noPartialDeliveries: boolean;
    transportation: string;
    deliveryAddress: [string, string, string];
    contact: string;
    additionalComments: string;
  };
  classifications: string[];
  totals: {
    quantity: number;
    ordered: number;
    fulfilled: number;
    remaining: number;
    subtotal: number;
    discount: number;
    freight: number;
    insurance: number;
    other: number;
    tax: number;
    total: number;
  };
  lines: OrderLine[];
}

export class Order {
  private constructor(private readonly props: OrderProps) {}

  static create(props: OrderProps): Order {
    return new Order(props);
  }

  toPrimitives(): OrderProps {
    return structuredClone(this.props);
  }
}
