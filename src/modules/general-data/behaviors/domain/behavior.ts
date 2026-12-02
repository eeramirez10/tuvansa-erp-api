export const behaviorPermission = 'MCIA5';
export const lineDiscountBehaviorPosition = 5;
export const receiveConfirmedPurchaseOrderBehaviorPosition = 68;
export const purchaseOrderRetentionBehaviorPosition = 109;

export interface WebBehaviorSetting {
  revision: number;
  override: boolean | null;
}

export interface WebBehaviorStore {
  load(): Promise<WebBehaviorSetting>;
  save(actor: string, revision: number, override: boolean | null, requestKey?: string): Promise<WebBehaviorSetting>;
}

export interface BehaviorCatalogStore {
  load(): Promise<Map<number, WebBehaviorSetting>>;
  save(position: number, actor: string, revision: number, override: boolean | null, requestKey?: string): Promise<WebBehaviorSetting>;
}

export const dedicatedBehaviorPositions: readonly number[] = [
  lineDiscountBehaviorPosition, receiveConfirmedPurchaseOrderBehaviorPosition, purchaseOrderRetentionBehaviorPosition,
];

export function behaviorFlag(flags: string | null | undefined, position: number) {
  const flag = flags?.[position - 1];
  return flag === '1' ? true : flag === '0' ? false : null;
}

export function canRetireReceivedPurchaseOrder(flags: string | null | undefined, override: boolean | null) {
  return behaviorFlag(flags, 69) === false
    && (override ?? behaviorFlag(flags, purchaseOrderRetentionBehaviorPosition)) === false;
}
export const behaviorModules = ['CLI', 'INV', 'PED', 'FACT', 'POS', 'PRV', 'OCOM', 'REC', 'PDC', 'CON', 'CIA'] as const;
export type BehaviorModule = typeof behaviorModules[number];

// undefined means the company record is missing. null is a missing native value.
export type ReadBehaviorFlags = () => Promise<string | null | undefined>;
