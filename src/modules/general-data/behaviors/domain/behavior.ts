export const behaviorPermission = 'MCIA5';
export const lineDiscountBehaviorPosition = 5;

export interface SalesDiscountBehavior {
  revision: number;
  override: boolean | null;
}

export interface SalesDiscountBehaviorStore {
  load(): Promise<SalesDiscountBehavior>;
  save(actor: string, revision: number, override: boolean | null): Promise<SalesDiscountBehavior>;
}

export function behaviorFlag(flags: string | null | undefined, position: number) {
  const flag = flags?.[position - 1];
  return flag === '1' ? true : flag === '0' ? false : null;
}
export const behaviorModules = ['CLI', 'INV', 'PED', 'FACT', 'POS', 'PRV', 'OCOM', 'REC', 'PDC', 'CON', 'CIA'] as const;
export type BehaviorModule = typeof behaviorModules[number];

// undefined means the company record is missing. null is a missing native value.
export type ReadBehaviorFlags = () => Promise<string | null | undefined>;
