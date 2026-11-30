export const behaviorPermission = 'MCIA5';
export const behaviorModules = ['CLI', 'INV', 'PED', 'FACT', 'POS', 'PRV', 'OCOM', 'REC', 'PDC', 'CON', 'CIA'] as const;
export type BehaviorModule = typeof behaviorModules[number];

// undefined means the company record is missing. null is a missing native value.
export type ReadBehaviorFlags = () => Promise<string | null | undefined>;
