import { ApplicationError } from '../../../../shared/domain/errors/application-error.js';
import { behaviorModules, type BehaviorModule, type ReadBehaviorFlags } from '../domain/behavior.js';
import { behaviorOptions } from '../domain/behavior-options.js';

export async function readBehaviors(readFlags: ReadBehaviorFlags, module?: BehaviorModule) {
  const flags = await readFlags();
  if (flags === undefined) throw new ApplicationError('No se encontró la empresa de México.', 'COMPANY_NOT_FOUND', 404);

  const items = behaviorOptions
    .filter(([, , ...modules]) => module === undefined || modules.includes(module))
    .map(([position, label, ...modules]) => {
      const flag = flags?.[position - 1];
      return { position, label, modules, enabled: flag === '1' ? true : flag === '0' ? false : null };
    });

  // No module has a complete verified inventory yet.
  return { items, pendingModules: behaviorModules };
}
