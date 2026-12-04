import { useUnit } from 'effector-vue/composition';
import {
  computed,
  type ComputedRef,
  type MaybeRefOrGetter,
  toValue,
} from 'vue';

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

const identity = <T>(value: T): T => value;

// Значение сохраняет ссылку, пока сравнение считает его прежним: зависящие от него
// вычисления и отрисовка тогда не запускаются.
const memo = <T>(
  get: () => T,
  isEqual: (next: T, prev: T) => boolean = Object.is,
): ComputedRef<T> => {
  let known = false;
  let prev: T;

  return computed(() => {
    const next = get();

    if (known && isEqual(next, prev)) {
      return prev;
    }

    known = true;
    prev = next;

    return next;
  });
};

/** Настоящий id экземпляра по id, который может быть алиасом. */
export function useResolvedId(
  aliases: AliasesSource,
  id: MaybeRefOrGetter<string | null | undefined>,
): ComputedRef<string | null> {
  const current = useUnit(aliases.$aliases);

  return memo(() => {
    const key = toValue(id) ?? null;

    return key === null ? null : resolveAlias(current.value, key);
  });
}

/**
 * Экземпляр по id или алиасу (или выбранное из него значение). Результат меняется, только
 * когда меняется свой экземпляр: запись в другие не будит тех, кто его читает.
 */
export function useInstance<State extends object>(
  model: InstancesSource<State>,
  id: MaybeRefOrGetter<string | null | undefined>,
): ComputedRef<State | undefined>;
export function useInstance<State extends object, Selected>(
  model: InstancesSource<State>,
  id: MaybeRefOrGetter<string | null | undefined>,
  selector: (state: State | undefined) => Selected,
  isEqual?: (next: Selected, prev: Selected) => boolean,
): ComputedRef<Selected>;
export function useInstance<State extends object, Selected>(
  model: InstancesSource<State>,
  id: MaybeRefOrGetter<string | null | undefined>,
  selector: (state: State | undefined) => Selected = identity as (
    state: State | undefined,
  ) => Selected,
  isEqual: (next: Selected, prev: Selected) => boolean = Object.is,
): ComputedRef<Selected> {
  const realId = useResolvedId({ $aliases: model.$aliases ?? $noAliases }, id);
  const instances = useUnit(model.$instances);

  return memo(() => {
    const key = realId.value;
    const all = instances.value;

    return selector(
      key === null || !Object.hasOwn(all, key) ? undefined : all[key],
    );
  }, isEqual);
}

/** Id экземпляров модели; меняется, только когда меняется их набор или порядок. */
export function useInstanceIds(model: IdsSource): ComputedRef<string[]> {
  const ids = useUnit(model.$ids);

  return memo(() => ids.value, sameIds);
}

/** События экземпляра, привязанные к id и к scope из Provider. */
export function useInstanceEvents<
  State extends object,
  Payloads extends Record<string, unknown>,
>(
  model: Model<State, Payloads>,
  id: MaybeRefOrGetter<Ids>,
): BoundEvents<Payloads> {
  const bound = useUnit(model.events) as Record<
    string,
    (params: { id: Ids; payload?: unknown }) => void
  >;
  const result: Record<string, (payload?: unknown) => void> = {};

  for (const [action, fire] of Object.entries(bound)) {
    // Id читается в момент вызова: событие всегда уходит текущему экземпляру.
    result[action] = payload => fire({ id: toValue(id), payload });
  }

  return result as BoundEvents<Payloads>;
}

/** Id детей одного родителя (по его id или алиасу); меняется, только когда меняется их набор или порядок. */
export function useChildIds(
  relation: Pick<Child, '$idsByParent'> & Partial<Pick<Child, 'parent'>>,
  parentId: MaybeRefOrGetter<string | null | undefined>,
): ComputedRef<string[]> {
  const realId = useResolvedId(
    relation.parent ?? { $aliases: $noAliases },
    parentId,
  );
  const index = useUnit(relation.$idsByParent);

  return memo(() => {
    const key = realId.value;

    return key === null ? noIds : (index.value[key] ?? noIds);
  }, sameIds);
}

/**
 * Id экземпляров, которые ссылаются на цель связи `ref`: по id (или алиасу) цели,
 * а для объединения — по ссылке `{ kind, id }`. Меняется, только когда меняется их набор или порядок.
 */
export function useReferrerIds<Models extends UnionModels>(
  relation: Ref<Union<Models>>,
  target: MaybeRefOrGetter<UnionRef<Models> | null | undefined>,
): ComputedRef<string[]>;
export function useReferrerIds(
  relation: Ref<ModelLike<any>>,
  target: MaybeRefOrGetter<string | null | undefined>,
): ComputedRef<string[]>;
export function useReferrerIds(
  relation: Ref<any>,
  target: MaybeRefOrGetter<
    string | { kind: string; id: string } | null | undefined
  >,
): ComputedRef<string[]> {
  const aliases = useUnit(relation.to.$aliases as Store<unknown>);
  const index = useUnit(relation.$idsByTarget as Store<unknown>);

  return memo(() => {
    const current = toValue(target);
    const kind =
      typeof current === 'object' && current !== null ? current.kind : null;
    const given = typeof current === 'string' ? current : (current?.id ?? null);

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
      members(aliases.value) as Record<string, string>,
      given,
    );
    const byId = members(index.value) as Referrers;

    return Object.hasOwn(byId, id) ? byId[id]! : noIds;
  }, sameIds);
}

/**
 * Вычисляемое значение одного экземпляра — по id или алиасу. Меняется, только когда
 * меняется само значение.
 */
export function useComputed<Result>(
  value: Computed<Result>,
  id: MaybeRefOrGetter<string | null | undefined>,
): ComputedRef<Result | undefined> {
  const realId = useResolvedId(value, id);
  const instances = useUnit(value.$instances);

  return memo(() => {
    const key = realId.value;
    const all = instances.value;

    return key !== null && Object.hasOwn(all, key) ? all[key] : undefined;
  });
}

/** Идёт ли работа задачи над экземпляром — по id или алиасу. */
export function useTaskPending(
  target: Pick<Task<any, any, any>, '$pending' | '$aliases'>,
  id: MaybeRefOrGetter<string | null | undefined>,
): ComputedRef<boolean> {
  const realId = useResolvedId(target, id);
  const pending = useUnit(target.$pending);

  return memo(() => {
    const key = realId.value;

    return key !== null && Object.hasOwn(pending.value, key);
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
  ref: MaybeRefOrGetter<UnionRef<Models> | null | undefined>,
): ComputedRef<UnionInstance<Models> | undefined> {
  const aliases = useUnit(union.$aliases);
  const instances = useUnit(union.$instances);

  return memo((): UnionInstance<Models> | undefined => {
    const current = toValue(ref);

    if (current === null || current === undefined) {
      return undefined;
    }

    const { kind } = current;
    const id = resolveAlias(
      (aliases.value[kind] as Record<string, string> | undefined) ?? {},
      current.id,
    );
    const state = readMember(
      instances.value[kind] as Instances<object> | undefined,
      id,
    );

    return state === undefined
      ? undefined
      : ({ kind, id, state } as UnionInstance<Models>);
  }, sameInstance);
}

/**
 * Дети одного родителя (или выбранное из них значение — сумма, счётчик).
 * Без селектора массив сохраняет ссылку, пока не поменялся ни один ребёнок;
 * с селектором результат меняется только при смене выбранного значения.
 */
export function useChildren<State extends object>(
  relation: Child<State>,
  parentId: MaybeRefOrGetter<string | null | undefined>,
): ComputedRef<State[]>;
export function useChildren<State extends object, Selected>(
  relation: Child<State>,
  parentId: MaybeRefOrGetter<string | null | undefined>,
  selector: (children: State[]) => Selected,
  isEqual?: (next: Selected, prev: Selected) => boolean,
): ComputedRef<Selected>;
export function useChildren<State extends object, Selected>(
  relation: Child<State>,
  parentId: MaybeRefOrGetter<string | null | undefined>,
  selector?: (children: State[]) => Selected,
  isEqual?: (next: Selected, prev: Selected) => boolean,
): ComputedRef<Selected | State[]> {
  const ids = useChildIds(relation, parentId);
  const instances = useUnit(relation.model.$instances);

  return memo(
    (): Selected | State[] => {
      const all = instances.value;
      const children = ids.value.flatMap(id => {
        const child = all[id];

        return child === undefined ? [] : [child];
      });

      return selector ? selector(children) : children;
    },
    selector
      ? ((isEqual ?? Object.is) as (
          next: Selected | State[],
          prev: Selected | State[],
        ) => boolean)
      : sameItems,
  );
}

// Одно значение из связи: id детей, сами дети, выбранное из них или вычисляемое значение.
function useRelated(
  spec: RelatedSpec,
  parentId: ComputedRef<string | null>,
): ComputedRef<unknown> {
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
  ref: MaybeRefOrGetter<UnionRef<Models> | null | undefined>,
): ComputedRef<UnionModelView<Models> | undefined> {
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
  const target = memo(
    (): { kind: string; id: string } | null => {
      const current = instance.value;

      return current === undefined
        ? null
        : { kind: current.kind, id: current.id };
    },
    (next, prev) =>
      next === prev ||
      (next !== null &&
        prev !== null &&
        next.kind === prev.kind &&
        next.id === prev.id),
  );
  const actions = memo(() => {
    // Читается только цель: состояние экземпляра действия не пересоздаёт.
    if (target.value === null) {
      return undefined;
    }

    const { kind, id } = target.value;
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

  return memo(() => {
    const current = instance.value;
    const currentActions = actions.value;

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
  ref: MaybeRefOrGetter<UnionRef<Models> | null | undefined>,
): ComputedRef<UnionModelView<Models> | undefined>;
/**
 * Всё про один экземпляр: состояние, события, запись и — по желанию — его дети.
 *
 * ```ts
 * const todo = useModel(Todos, () => props.id, {
 *   subtaskIds: subtasks,
 *   done: childrenOf(subtasks, countCompleted),
 * });
 *
 * todo.state?.title; todo.events.toggled(); todo.remove();
 * todo.subtaskIds; todo.done;
 * ```
 *
 * Id может быть алиасом. Свойства результата читаются как свойства `props` — в шаблоне
 * и в `computed`: каждое отслеживается отдельно, а деструктуризация эту связь разрывает.
 */
export function useModel<
  State extends object,
  Payloads extends Record<string, unknown>,
  Related extends Record<string, RelatedSpec> = Record<never, RelatedSpec>,
>(
  model: Model<State, Payloads>,
  id: MaybeRefOrGetter<string | null | undefined>,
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
      idOrRef as MaybeRefOrGetter<UnionRef<any> | null | undefined>,
    );
  }

  return useSingleModel(
    target,
    idOrRef as MaybeRefOrGetter<string | null | undefined>,
    related,
  );
}

function useSingleModel(
  model: Model<any, any>,
  id: MaybeRefOrGetter<string | null | undefined>,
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
    const current = realId.value;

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
      return realId.value;
    },
    get exists() {
      return state.value !== undefined;
    },
    get state() {
      return state.value;
    },
    events,
    update: (data: unknown) => withId(current => update({ id: current, data })),
    remove: () => withId(remove),
  };

  for (const [key, spec] of Object.entries(related)) {
    const value = useRelated(spec, realId);

    Object.defineProperty(view, key, {
      get: () => value.value,
      enumerable: true,
    });
  }

  return view;
}
