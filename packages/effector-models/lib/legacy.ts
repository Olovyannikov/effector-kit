// Opt-in 0.12 model runtime for applications still consuming its snapshots.
import { factorySid } from './model/effector/factory-sid';
import {
  type ModelApi,
  type ModelSetup,
  type NamedModel,
  setup,
  type SetupContext,
  type SetupOptions,
} from './model/setup';

export {
  type InstanceState,
  type Model,
  type ModelApi,
  type ModelEmitted,
  type ModelEvents,
  type ModelOptions,
  type ModelSetup,
  type NamedModel,
  type AtEvents,
  type EffectConfig,
  type Run,
  type SetupContext,
  type SetupOptions,
  type SpawnApi,
  type SpawnConfig,
} from './model/setup';
/**
 * Модель: юниты, которые создаются динамически и объединены по смыслу. Внутри
 * функции — любые юниты и логика, наружу — то, что она вернула; экземпляры
 * создаются по id.
 *
 * Результат — сразу модель с экземплярами; `single` и `keyed` запускают описание
 * ещё раз, например внутри другого описания.
 *
 * Модели нужны sid. Они строятся из `name`; без имени их даёт плагин Effector
 * (Babel или SWC), если пакет `@effector-tools/models` указан в его опции `factories`.
 * Модели с `serialize: 'ignore'` не нужно ни то, ни другое. Иначе экземпляров нет —
 * остаются только `single` и `keyed`.
 */
export function model<Api extends ModelApi>(
  create: (context: SetupContext) => Api,
  options: SetupOptions = {},
): NamedModel<Api> {
  const description = setup(create);
  const again = { single: description.single, keyed: description.keyed };
  const { name, ...keyedOptions } = options;

  if (name !== undefined) {
    return { ...description.keyed(name, keyedOptions), ...again };
  }

  // Имени нет. Если вызов обёрнут плагином Effector, sid модели получают его
  // префикс сами — достаточно запустить её здесь же, внутри вызова.
  if (factorySid() !== null) {
    return { ...description.keyed('model', keyedOptions), ...again };
  }

  // Несериализуемой модели стабильные sid не нужны — хватит уникальных.
  if (keyedOptions.serialize === 'ignore') {
    anonymous += 1;

    return {
      ...description.keyed(`anonymous#${anonymous}`, keyedOptions),
      ...again,
    };
  }

  return withoutInstances(again);
}

let anonymous = 0;

const instanceMembers = [
  'name',
  '$ids',
  '$instances',
  'create',
  'delete',
  'deleted',
  'instance',
  'events',
  'emitted',
  'destroy',
  'effect',
  'spawn',
] as const;

// Без имени и без плагина у экземпляров не было бы sid. Обращение к ним — ошибка
// с объяснением, а не экземпляры, состояние которых молча не сериализуется.
function withoutInstances<Api extends ModelApi>(
  again: Pick<ModelSetup<Api>, 'single' | 'keyed'>,
): NamedModel<Api> {
  const result = { ...again, '~kind': 'setup' };

  for (const member of instanceMembers) {
    Object.defineProperty(result, member, {
      get() {
        throw new Error(
          `model(): "${member}" belongs to the instances of a model, and they need a name. ` +
            `Pass it — model(() => ..., { name }) — or add '@effector-tools/models' ` +
            `to "factories" of the Effector Babel/SWC plugin, ` +
            `or pass { serialize: 'ignore' } if the instances are not serialized.`,
        );
      },
    });
  }

  return result as unknown as NamedModel<Api>;
}
