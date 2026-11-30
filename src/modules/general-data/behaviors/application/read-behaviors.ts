import { ApplicationError } from '../../../../shared/domain/errors/application-error.js';
import type { BehaviorModule, ReadBehaviorFlags } from '../domain/behavior.js';
import { behaviorModulesWithPendingOptions, behaviorOptions } from '../domain/behavior-options.js';

export async function readBehaviors(readFlags: ReadBehaviorFlags, module?: BehaviorModule) {
  const flags = await readFlags();
  if (flags === undefined) throw new ApplicationError('No se encontró la empresa de México.', 'COMPANY_NOT_FOUND', 404);

  const items = behaviorOptions
    .filter(([, , ...modules]) => module === undefined || modules.includes(module))
    .map(([position, label, ...modules]) => {
      const flag = flags?.[position - 1];
      return { position, label, modules, enabled: flag === '1' ? true : flag === '0' ? false : null };
    });

  return { items, pendingModules: behaviorModulesWithPendingOptions };
}
