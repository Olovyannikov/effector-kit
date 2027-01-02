import { attach, combine, type EventCallable, is, type Store } from 'effector';

/** Id экземпляра для `at`: строка-константа или стор, где `null` — экземпляра нет. */
export type AtId = string | Store<string | null>;

/**
 * Один экземпляр по id из стора: его состояние и события без `id`. Событие уходит
 * в экземпляр, чей id в сторе в момент вызова; при `null` оно теряется молча.
 */
export interface At<State, Events> {
  /** Состояние экземпляра; `null`, если id пуст или экземпляра нет. */
  readonly $state: Store<State | null>;
  readonly events: Events;
}

interface Source<State> {
  readonly $instances: Store<Record<string, State>>;
  readonly $aliases?: Store<Record<string, string>>;
  readonly events: Record<string, EventCallable<any>>;
}

const noAliases: Record<string, string> = {};

// Общая часть `at` коллекции и модели.
export function atOf<State, Events>(
  source: Source<State>,
  id: AtId,
): At<State, Events> {
  const $id: Store<string | null> | string = id;
  const pick = (
    instances: Record<string, State>,
    aliases: Record<string, string>,
    key: string | null,
  ): State | null => {
    if (key === null) {
      return null;
    }

    const real = Object.hasOwn(aliases, key) ? aliases[key]! : key;

    return Object.hasOwn(instances, real) ? instances[real]! : null;
  };
  const $aliases = source.$aliases;
  let $state: Store<State | null>;

  if (typeof $id === 'string') {
    $state =
      $aliases === undefined
        ? source.$instances.map(instances => pick(instances, noAliases, $id))
        : combine(source.$instances, $aliases, (instances, aliases) =>
            pick(instances, aliases, $id),
          );
  } else if (is.store($id)) {
    $state =
      $aliases === undefined
        ? combine(source.$instances, $id, (instances, key) =>
            pick(instances, noAliases, key),
          )
        : combine(source.$instances, $aliases, $id, pick);
  } else {
    throw new TypeError('at: the id is a string or a store');
  }

  // Каждый вызов доходит до экземпляра: `prepend` и эффект с источником не
  // склеивают вызовы одного такта, в отличие от `sample`.
  const events = Object.fromEntries(
    Object.entries(source.events).map(([name, target]) => {
      if (typeof $id === 'string') {
        return [
          name,
          target.prepend((payload: unknown) => ({ id: $id, payload })),
        ];
      }

      const forwardFx = attach({
        source: $id,
        effect: (key: string | null, payload: unknown) => {
          if (key !== null) {
            target({ id: key, payload });
          }
        },
      });

      return [name, forwardFx.prepend((payload: unknown) => payload)];
    }),
  ) as Events;

  return { $state, events };
}
