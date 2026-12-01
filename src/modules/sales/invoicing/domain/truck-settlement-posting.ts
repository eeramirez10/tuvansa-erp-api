export const truckReturnTypes = ['A', 'B', 'C'] as const;
export type TruckReturnType = typeof truckReturnTypes[number];
export type TruckReturnMovement = `C${TruckReturnType}`;
export type TruckPayeeRole = 'driver' | 'helper' | 'secondHelper';

export interface TruckPostingSource {
  number: string;
  warehouse: string;
  payees: Record<TruckPayeeRole, { code: string; exists: boolean }>;
  warehouses: string[];
  movements: Record<TruckReturnMovement, Array<{ company: number; module: number; effect: number }>>;
  existingDocuments: string[];
}

export interface TruckSettlementPostingPreview {
  documents: Array<{
    number: string;
    type: TruckReturnType;
    movement: TruckReturnMovement;
    warehouse: string;
    warehouseConfigured: boolean;
    movementTypes: TruckPostingSource['movements'][TruckReturnMovement];
    exists: boolean;
    lines: Array<{ code: string; branch: number; quantity: number; price: number }>;
  }>;
  payees: Array<{ role: TruckPayeeRole; code: string; exists: boolean; nominalAmount: number | null }>;
}
