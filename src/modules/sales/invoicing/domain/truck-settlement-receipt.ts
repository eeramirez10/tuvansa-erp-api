import type { TruckPayeeRole, TruckReturnMovement, TruckReturnType } from './truck-settlement-posting.js';

export interface TruckSettlementReceipt {
  invoiceId: number;
  number: string;
  date: string;
  userId: number;
  origin: { issuedAt: string; dueAt: string | null; orderNumber: string };
  documents: Array<{ id: number; number: string; type: TruckReturnType; warehouse: string; total: number }>;
  credits: Array<{ id: number; movement: TruckReturnMovement; amount: number }>;
  commissions: Array<{
    id: number; supplierId: number; code: string; role: TruckPayeeRole; movement: string; amount: number;
    createdSupplier?: boolean;
  }>;
}
