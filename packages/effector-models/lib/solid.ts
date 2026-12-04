import { useUnit } from 'effector-solid';
import { type Accessor, createMemo, untrack } from 'solid-js';

import type { EventCallable, Store } from 'effector';

import type { Computed } from './computed';
import { type Ids, type Instances, type Model, resolveAlias } from './model';
import type {
  Child,
  ModelLike,
  Ref,
  Referrers,
  Union,
  UnionModels,
  UnionRef,
} from './relations';
import type { Task } from './task';
import {
  $noAliases,
  type AliasesSource,
  type BoundEvents,
  type IdsSource,
  type InstancesSource,
  isChildrenSpec,
  isComputed,
  type ModelView,
  noIds,
  readMember,
  type RelatedSpec,
  type RelatedValues,
  type ReservedKeys,
  sameIds,
  sameItems,
  separator,
  type UnionInstance,
  type UnionModelView,
} from './view';

export {
  childrenOf,
  type ChildrenSpec,
  type ModelView,
  type UnionInstance,
  type UnionModelView,
} from './view';

/**
 * Значение или функция, которая его читает. Функцию передают, когда значение меняется
 * со временем: `() => props.id`.
 */
export type MaybeAccessor<T> = T | Accessor<T>;

const read = <T>(value: MaybeAccessor<T>): T =>
  typeof value === 'function' ? (value as Accessor<T>)() : value;

const identity = <T>(value: T): T => value;

// Solid сравнивает «было, стало»; сравнения пакета — «стало, было».
const equals = <T>(
  isEqual: (next: T, prev: T) => boolean,
): { equals: (prev: T, next: T) => boolean } => ({
  equals: (prev, next) => isEqual(next, prev),
});

/** Настоящий id экземпляра по id, который может быть алиасом. */
export function useResolvedId(
  aliases: AliasesSource,
  id: MaybeAccessor<string | null | undefined>,
): Accessor<string | null> {
  const current = useUnit(aliases.$aliases);

  return createMemo(() => {
    const key = read(id) ?? null;

    return key === null ? null : resolveAlias(current(), key);
  });
}

/**
 * Экземпляр по id или алиасу (или выбранное из него значение). Результат меняется, только
 * когда меняется свой экземпляр: запись в другие не будит тех, кто его читает.
 */
export function useInstance<State extends object>(
  model: InstancesSource<State>,
  id: MaybeAccessor<string | null | undefined>,
): Accessor<State | undefined>;
export function useInstance<State extends object, Selected>(
  model: InstancesSource<State>,
  id: MaybeAccessor<string | null | undefined>,
  selector: (state: State | undefined) => Selected,
  isEqual?: (next: Selected, prev: Selected) => boolean,
): Accessor<Selected>;
export function useInstance<State extends object, Selected>(
  model: InstancesSource<State>,
  id: MaybeAccessor<string | null | undefined>,
  selector: (state: State | undefined) => Selected = identity as (
    state: State | undefined,
  ) => Selected,
  isEqual: (next: Selected, prev: Selected) => boolean = Object.is,
): Accessor<Selected> {
  const realId = useResolvedId({ $aliases: model.$aliases ?? $noAliases }, id);
  const instances = useUnit(model.$instances);

  return createMemo(
    () => {
      const key = realId();
      const all = instances();

      return selector(
        key === null || !Object.hasOwn(all, key) ? undefined : all[key],
      );
    },
    undefined,
    equals(isEqual),
  );
}

/** Id экземпляров модели; меняется, только когда меняется их набор или порядок. */
export function useInstanceIds(model: IdsSource): Accessor<string[]> {
  const ids = useUnit(model.$ids);

  return createMemo(ids, undefined, equals(sameIds));
}

/** События экземпляра, привязанные к id и к scope из Provider. */
export function useInstanceEvents<
  State extends object,
  Payloads extends Record<string, unknown>,
>(
  model: Model<State, Payloads>,
  id: MaybeAccessor<Ids>,
): BoundEvents<Payloads> {
  const bound = useUnit(model.events) as Record<
    string,
    (params: { id: Ids; payload?: unknown }) => void
  >;
  const result: Record<string, (payload?: unknown) => void> = {};

  for (const [action, fire] of Object.entries(bound)) {
    // Id читается в момент вызова: событие всегда уходит текущему экземпляру.
    result[action] = payload => fire({ id: untrack(() => read(id)), payload });
  }

  return result as BoundEvents<Payloads>;
}

/** Id детей одного родителя (по его id или алиасу); меняется, только когда меняется их набор или порядок. */
export function useChildIds(
  relation: Pick<Child, '$idsByParent'> & Partial<Pick<Child, 'parent'>>,
  parentId: MaybeAccessor<string | null | undefined>,
): Accessor<string[]> {
  const realId = useResolvedId(
    relation.parent ?? { $aliases: $noAliases },
    parentId,
  );
  const index = useUnit(relation.$idsByParent);

  return createMemo(
    () => {
      const key = realId();

      return key === null ? noIds : (index()[key] ?? noIds);
    },
    undefined,
    equals(sameIds),
  );
}

/**
 * Id экземпляров, которые ссылаются на цель связи `ref`: по id (или алиасу) цели,
 * а для объединения — по ссылке `{ kind, id }`. Меняется, только когда меняется их набор или порядок.
 */
export function useReferrerIds<Models extends UnionModels>(
  relation: Ref<Union<Models>>,
  target: MaybeAccessor<UnionRef<Models> | null | undefined>,
): Accessor<string[]>;
export function useReferrerIds(
  relation: Ref<ModelLike<any>>,
  target: MaybeAccessor<string | null | undefined>,
): Accessor<string[]>;
export function useReferrerIds(
  relation: Ref<any>,
  target: MaybeAccessor<
    string | { kind: string; id: string } | null | undefined
  >,
): Accessor<string[]> {
  const aliases = useUnit(relation.to.$aliases as Store<unknown>);
  const index = useUnit(relation.$idsByTarget as Store<unknown>);

  return createMemo(
    () => {
      const current = read(target);
      const kind =
        typeof current === 'object' && current !== null ? current.kind : null;
      const given =
        typeof current === 'string' ? current : (current?.id ?? null);

      if (given === null) {
        return noIds;
      }

      const members = (value: unknown): Record<string, unknown> =>
        (kind === null
          ? value
          : ((value as Record<string, unknown>)[kind] ?? {})) as Record<
          string,
          unknown
        >;
      const id = resolveAlias(
        members(aliases()) as Record<string, string>,
        given,
      );
      const byId = members(index()) as Referrers;

      return Object.hasOwn(byId, id) ? byId[id]! : noIds;
    },
    undefined,
    equals(sameIds),
  );
}

/**
 * Вычисляемое значение одного экземпляра — по id или алиасу. Меняется, только когда
 * меняется само значение.
 */
export function useComputed<Result>(
  value: Computed<Result>,
  id: MaybeAccessor<string | null | undefined>,
): Accessor<Result | undefined> {
  const realId = useResolvedId(value, id);
  const instances = useUnit(value.$instances);

  return createMemo(() => {
    const key = realId();
    const all = instances();

    return key !== null && Object.hasOwn(all, key) ? all[key] : undefined;
  });
}

/** Идёт ли работа задачи над экземпляром — по id или алиасу. */
export function useTaskPending(
  target: Pick<Task<any, any, any>, '$pending' | '$aliases'>,
  id: MaybeAccessor<string | null | undefined>,
): Accessor<boolean> {
  const realId = useResolvedId(target, id);
  const pending = useUnit(target.$pending);

  return createMemo(() => {
    const key = realId();

    return key !== null && Object.hasOwn(pending(), key);
  });
}

const sameInstance = (
  next: { kind: string; id: string; state: unknown } | undefined,
  prev: { kind: string; id: string; state: unknown } | undefined,
): boolean =>
  next === prev ||
  (next !== undefined &&
    prev !== undefined &&
    next.kind === prev.kind &&
    next.id === prev.id &&
    next.state === prev.state);

/**
 * Экземпляр по ссылке `{ kind, id }`; id может быть алиасом, в результате — настоящий id.
 * Результат сохраняет ссылку, пока экземпляр не поменялся.
 */
export function useUnionInstance<Models extends UnionModels>(
  union: Union<Models>,
  ref: MaybeAccessor<UnionRef<Models> | null | undefined>,
): Accessor<UnionInstance<Models> | undefined> {
  const aliases = useUnit(union.$aliases);
  const instances = useUnit(union.$instances);

  return createMemo(
    (): UnionInstance<Models> | undefined => {
      const current = read(ref);

      if (current === null || current === undefined) {
        return undefined;
      }

      const { kind } = current;
      const id = resolveAlias(
        (aliases()[kind] as Record<string, string> | undefined) ?? {},
        current.id,
      );
      const state = readMember(
        instances()[kind] as Instances<object> | undefined,
        id,
      );

      return state === undefined
        ? undefined
        : ({ kind, id, state } as UnionInstance<Models>);
    },
    undefined,
    equals(sameInstance),
  );
}

/**
 * Дети одного родителя (или выбранное из них значение — сумма, счётчик).
 * Без селектора массив сохраняет ссылку, пока не поменялся ни один ребёнок;
 * с селектором результат меняется только при смене выбранного значения.
 */
export function useChildren<State extends object>(
  relation: Child<State>,
  parentId: MaybeAccessor<string | null | undefined>,
): Accessor<State[]>;
export function useChildren<State extends object, Selected>(
  relation: Child<State>,
  parentId: MaybeAccessor<string | null | undefined>,
  selector: (children: State[]) => Selected,
  isEqual?: (next: Selected, prev: Selected) => boolean,
): Accessor<Selected>;
export function useChildren<State extends object, Selected>(
  relation: Child<State>,
  parentId: MaybeAccessor<string | null | undefined>,
  selector?: (children: State[]) => Selected,
  isEqual?: (next: Selected, prev: Selected) => boolean,
): Accessor<Selected | State[]> {
  const ids = useChildIds(relation, parentId);
  const instances = useUnit(relation.model.$instances);

  return createMemo(
    (): Selected | State[] => {
      const all = instances();
      const children = ids().flatMap(id => {
        const child = all[id];

        return child === undefined ? [] : [child];
      });

      return selector ? selector(children) : children;
    },
    undefined,
    equals<Selected | State[]>(
      selector
        ? ((isEqual ?? Object.is) as (
            next: Selected | State[],
            prev: Selected | State[],
          ) => boolean)
        : sameItems,
    ),
  );
}

// Одно значение из связи: id детей, сами дети, выбранное из них или вычисляемое значение.
function useRelated(
  spec: RelatedSpec,
  parentId: Accessor<string | null>,
): Accessor<unknown> {
  if (isComputed(spec)) {
    return useComputed(spec, parentId);
  }

  if (isChildrenSpec(spec)) {
    return spec.selector
      ? useChildren(spec.relation, parentId, spec.selector, spec.isEqual)
      : useChildren(spec.relation, parentId);
  }

  return useChildIds(spec, parentId);
}

function useUnionModel<Models extends UnionModels>(
  union: Union<Models>,
  ref: MaybeAccessor<UnionRef<Models> | null | undefined>,
): Accessor<UnionModelView<Models> | undefined> {
  const instance = useUnionInstance(union, ref);
  const units: Record<string, EventCallable<any>> = {};

  for (const [kind, member] of Object.entries(union.models)) {
    units[`update${separator}${kind}`] = member.update;
    units[`delete${separator}${kind}`] = member.delete;

    const events =
      (member as { events?: Record<string, EventCallable<any>> }).events ?? {};

    for (const [action, event] of Object.entries(events)) {
      units[`event${separator}${kind}${separator}${action}`] = event;
    }
  }

  const bound = useUnit(units) as Record<string, (params: unknown) => void>;
  // Действия зависят только от вида и id: их ссылки переживают изменения состояния.
  const target = createMemo(() => {
    const current = instance();

    return current === undefined
      ? null
      : `${current.kind}${separator}${current.id}`;
  });
  const actions = createMemo(() => {
    if (target() === null) {
      return undefined;
    }

    const { kind, id } = untrack(instance)!;
    const events: Record<string, (payload?: unknown) => void> = {};
    const prefix = `event${separator}${kind}${separator}`;

    for (const [key, fire] of Object.entries(bound)) {
      if (key.startsWith(prefix)) {
        events[key.slice(prefix.length)] = payload => fire({ id, payload });
      }
    }

    return {
      events,
      update: (data: unknown) =>
        bound[`update${separator}${kind}`]!({ id, data }),
      remove: () => bound[`delete${separator}${kind}`]!(id),
    };
  });

  return createMemo(() => {
    const current = instance();
    const currentActions = actions();

    return current === undefined || currentActions === undefined
      ? undefined
      : ({
          ...current,
          ...currentActions,
        } as unknown as UnionModelView<Models>);
  });
}

/**
 * Экземпляр объединения по ссылке `{ kind, id }`: состояние, события своей модели, запись и удаление.
 * `undefined`, если экземпляра нет.
 */
export function useModel<Models extends UnionModels>(
  union: Union<Models>,
  ref: MaybeAccessor<UnionRef<Models> | null | undefined>,
): Accessor<UnionModelView<Models> | undefined>;
/**
 * Всё про один экземпляр: состояние, события, запись и — по желанию — его дети.
 *
 * ```tsx
 * const todo = useModel(Todos, () => props.id, {
 *   subtaskIds: subtasks,
 *   done: childrenOf(subtasks, countCompleted),
 * });
 *
 * todo.state?.title; todo.events.toggled(); todo.remove();
 * todo.subtaskIds; todo.done;
 * ```
 *
 * Id может быть алиасом. Свойства результата читаются как свойства `props`: каждое
 * отслеживается отдельно, а деструктуризация эту связь разрывает.
 */
export function useModel<
  State extends object,
  Payloads extends Record<string, unknown>,
  Related extends Record<string, RelatedSpec> = Record<never, RelatedSpec>,
>(
  model: Model<State, Payloads>,
  id: MaybeAccessor<string | null | undefined>,
  related?: Related & { readonly [K in ReservedKeys]?: never },
): ModelView<State, Payloads> & RelatedValues<Related>;
export function useModel(
  target: Model<any, any> | Union<any>,
  idOrRef: unknown,
  related?: Record<string, RelatedSpec>,
): unknown {
  if ('~kind' in target) {
    return useUnionModel(
      target,
      idOrRef as MaybeAccessor<UnionRef<any> | null | undefined>,
    );
  }

  return useSingleModel(
    target,
    idOrRef as MaybeAccessor<string | null | undefined>,
    related,
  );
}

function useSingleModel(
  model: Model<any, any>,
  id: MaybeAccessor<string | null | undefined>,
  related: Record<string, RelatedSpec> = {},
): unknown {
  const realId = useResolvedId(model, id);
  const state = useInstance(model, realId);
  const bound = useUnit(model.events) as Record<
    string,
    (params: { id: Ids; payload?: unknown }) => void
  >;
  const { update, remove } = useUnit({
    update: model.update,
    remove: model.delete,
  }) as {
    update: (params: { id: string; data: unknown }) => void;
    remove: (id: string) => void;
  };
  // Действия читают id в момент вызова.
  const withId = (run: (id: string) => void): void => {
    const current = untrack(realId);

    if (current !== null) {
      run(current);
    }
  };
  const events: Record<string, (payload?: unknown) => void> = {};

  for (const [action, fire] of Object.entries(bound)) {
    events[action] = payload =>
      withId(current => fire({ id: current, payload }));
  }

  const view = {
    get id() {
      return realId();
    },
    get exists() {
      return state() !== undefined;
    },
    get state() {
      return state();
    },
    events,
    update: (data: unknown) => withId(current => update({ id: current, data })),
    remove: () => withId(remove),
  };

  for (const [key, spec] of Object.entries(related)) {
    Object.defineProperty(view, key, {
      get: useRelated(spec, realId),
      enumerable: true,
    });
  }

  return view;
}
