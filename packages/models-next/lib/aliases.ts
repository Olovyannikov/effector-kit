import type { EventCallable, Store } from 'effector';

import type { AliasParams, Ids, Model } from './model';

/** Часть модели, нужная алиасам. */
export type AliasTarget = Pick<
  Model<object, Record<never, unknown>>,
  '$aliases' | 'alias' | 'unalias'
>;

export interface Aliases {
  /** Алиас → настоящий id экземпляра. */
  readonly $aliases: Store<Record<string, string>>;
  readonly add: EventCallable<AliasParams | AliasParams[]>;
  readonly remove: EventCallable<Ids>;
  /** Возвращает то же событие: события модели сами принимают алиасы. */
  readonly resolved: <Params extends { id: Ids }>(
    target: EventCallable<Params>,
  ) => EventCallable<Params>;
}

/**
 * @deprecated Алиасы встроены в модель: `model.$aliases`, `model.alias`, `model.unalias`,
 * а события и хуки принимают алиас вместо id. Обёртка оставлена для кода, написанного под alpha.2.
 */
export function aliases(model: AliasTarget): Aliases {
  return {
    $aliases: model.$aliases,
    add: model.alias,
    remove: model.unalias,
    resolved: target => target,
  };
}
