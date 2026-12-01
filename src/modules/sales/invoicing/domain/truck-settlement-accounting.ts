import type { TruckPayeeRole } from './truck-settlement-posting.js';

export interface TruckSettlementAccountingProduct {
  id: number;
  code: string;
  description: string;
  unit: string;
  cost: number;
  taxCategory: number;
  service: boolean;
  usesLayers: boolean;
}

export interface TruckSettlementAccountingSource {
  invoiceId: number;
  customerId: number;
  customerCode: string;
  customerName: string;
  number: string;
  issuedAt: string;
  dueAt: string | null;
  orderNumber: string;
  currency: number;
  exchangeRate: number;
  warehouseStock: boolean;
  customerExists: boolean;
  childType: { code: string; vat: number } | null;
  products: TruckSettlementAccountingProduct[];
  suppliers: Record<TruckPayeeRole, number>;
  hasPayableDocuments: boolean;
}
