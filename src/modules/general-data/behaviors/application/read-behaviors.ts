import { ApplicationError } from '../../../../shared/domain/errors/application-error.js';
import { behaviorFlag, type BehaviorModule, type ReadBehaviorFlags } from '../domain/behavior.js';
import { behaviorModulesWithPendingOptions, behaviorOptions } from '../domain/behavior-options.js';

export async function readBehaviors(readFlags: ReadBehaviorFlags, module?: BehaviorModule) {
  const flags = await readFlags();
  if (flags === undefined) throw new ApplicationError('No se encontró la empresa de México.', 'COMPANY_NOT_FOUND', 404);

  const items = behaviorOptions
    .filter(([, , ...modules]) => module === undefined || modules.includes(module))
    .map(([position, label, ...modules]) => ({ position, label, modules, enabled: behaviorFlag(flags, position) }));

  return { items, pendingModules: behaviorModulesWithPendingOptions };
}
