import {
  createEvent,
  createStore,
  type EventCallable,
  sample,
  type Store,
} from 'effector';

import type { Ids, Model } from './model';

/** Часть модели, нужная алиасам. */
export type AliasTarget<State extends object> = Pick<
  Model<State, Record<never, unknown>>,
  'name' | '$instances' | 'create' | 'upsert' | 'delete' | 'clear' | 'rename'
>;

export interface AliasParams {
  alias: string;
  /** Id экземпляра или другой алиас: хранится всегда настоящий id. */
  id: string;
}

export interface Aliases {
  /** Алиас → настоящий id экземпляра. */
  readonly $aliases: Store<Record<string, string>>;
  /** Добавляет алиасы; алиас на несуществующий экземпляр не создаётся. */
  readonly add: EventCallable<AliasParams | AliasParams[]>;
  readonly remove: EventCallable<Ids>;
  /**
   * Событие с тем же payload, что у исходного, но id в нём могут быть алиасами:
   * перед отправкой они заменяются настоящими.
   */
  readonly resolved: <Params extends { id: Ids }>(
    target: EventCallable<Params>,
  ) => EventCallable<Params>;
}

/** Настоящий id по алиасу; id без алиаса возвращается как есть. */
export function resolveAlias(
  aliases: Record<string, string>,
  id: string,
): string {
  return Object.hasOwn(aliases, id) ? aliases[id]! : id;
}

const toList = (ids: Ids): readonly string[] =>
  typeof ids === 'string' ? [ids] : ids;

const without = (
  aliases: Record<string, string>,
  isRemoved: (alias: string, id: string) => boolean,
): Record<string, string> => {
  let next = aliases;

  for (const [alias, id] of Object.entries(aliases)) {
    if (isRemoved(alias, id)) {
      if (next === aliases) {
        next = { ...aliases };
      }

      delete next[alias];
    }
  }

  return next;
};

/**
 * Алиасы: один экземпляр доступен под несколькими id — например, под id из
 * маршрута и под id с сервера. Экземпляр по-прежнему хранится один раз;
 * алиасы — отдельный стор, который следует за жизнью экземпляров.
 */
export function aliases<State extends object>(
  model: AliasTarget<State>,
): Aliases {
  const $aliases = createStore<Record<string, string>>(
    {},
    {
      sid: `effector-models:${model.name}:aliases`,
      name: `${model.name}/$aliases`,
    },
  );
  const add = createEvent<AliasParams | AliasParams[]>({
    name: `${model.name}/aliasAdded`,
  });
  const remove = createEvent<Ids>({ name: `${model.name}/aliasRemoved` });

  sample({
    clock: add,
    source: { current: $aliases, instances: model.$instances },
    fn: ({ current, instances }, params) => {
      let next = current;

      for (const { alias, id } of Array.isArray(params) ? params : [params]) {
        const target = resolveAlias(next, id);

        // Настоящий id всегда важнее алиаса с тем же значением.
        if (
          !Object.hasOwn(instances, target) ||
          Object.hasOwn(instances, alias) ||
          next[alias] === target
        ) {
          continue;
        }

        if (next === current) {
          next = { ...current };
        }

        next[alias] = target;
      }

      return next;
    },
    target: $aliases,
  });

  sample({
    clock: remove,
    source: $aliases,
    fn: (current, ids) => {
      const removed = toList(ids);

      return without(current, alias => removed.includes(alias));
    },
    target: $aliases,
  });

  // Удалённый экземпляр забирает свои алиасы; удаление по алиасу не поддерживается самим `delete` —
  // для него есть `resolved(model.delete)`.
  sample({
    clock: model.delete,
    source: $aliases,
    fn: (current, ids) => {
      const deleted = toList(ids);

      return without(current, (_, id) => deleted.includes(id));
    },
    target: $aliases,
  });

  sample({
    clock: model.clear,
    source: $aliases,
    filter: current => Object.keys(current).length > 0,
    fn: (): Record<string, string> => ({}),
    target: $aliases,
  });

  // Экземпляр, созданный с id существующего алиаса, вытесняет этот алиас.
  sample({
    clock: [model.create, model.upsert],
    source: $aliases,
    fn: (current, params) => {
      const created = (Array.isArray(params) ? params : [params]).map(
        ({ id }) => id,
      );

      return without(current, alias => created.includes(alias));
    },
    target: $aliases,
  });

  sample({
    clock: model.rename,
    source: $aliases,
    fn: (current, { from, to }) => {
      let next = without(current, alias => alias === to);

      for (const [alias, id] of Object.entries(next)) {
        if (id === from) {
          if (next === current) {
            next = { ...current };
          }

          next[alias] = to;
        }
      }

      return next;
    },
    target: $aliases,
  });

  const resolved = <Params extends { id: Ids }>(
    target: EventCallable<Params>,
  ): EventCallable<Params> => {
    const event = createEvent<Params>();

    sample({
      clock: event,
      source: $aliases,
      fn: (current, params) => {
        const { id } = params;

        return {
          ...params,
          id:
            typeof id === 'string'
              ? resolveAlias(current, id)
              : id.map(item => resolveAlias(current, item)),
        };
      },
      target: target,
    });

    return event;
  };

  return { $aliases, add, remove, resolved };
}
