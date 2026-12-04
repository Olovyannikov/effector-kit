import { useStoreMap, useUnit } from 'effector-react';
import { useMemo } from 'react';

import { createStore, type EventCallable, type Store } from 'effector';

import type { Computed } from './computed';
import type { Task } from './task';
import {
  type Ids,
  type InstanceEventParams,
  type Instances,
  type Model,
  resolveAlias,
} from './model';
import type {
  Child,
  ModelLike,
  Ref,
  Referrers,
  Union,
  UnionInstances,
  UnionModels,
  UnionRef,
} from './relations';

/** Хукам чтения нужна только часть модели — подходит любая модель с этими сторами. */
type AliasesSource = { readonly $aliases: Store<Record<string, string>> };
type InstancesSource<State> = {
  readonly $instances: Store<Instances<State>>;
} & Partial<AliasesSource>;

// Для источников без алиасов; в serialize не попадает.
const $noAliases = createStore<Record<string, string>>(
  {},
  { serialize: 'ignore' },
);
type IdsSource = { readonly $ids: Store<string[]> };

interface Boxed<T> {
  value: T;
}

const identity = <T>(value: T): T => value;

/** Настоящий id экземпляра по id, который может быть алиасом. */
export function useResolvedId(aliases: AliasesSource, id: string): string;
export function useResolvedId(
  aliases: AliasesSource,
  id: string | null | undefined,
): string | null;
export function useResolvedId(
  aliases: AliasesSource,
  id: string | null | undefined,
): string | null {
  const boxed = useStoreMap({
    store: aliases.$aliases,
    keys: [id ?? null],
    fn: (current, [key]): Boxed<string | null> => ({
      value: key === null ? null : resolveAlias(current, key),
    }),
    updateFilter: (next: Boxed<string | null>, prev: Boxed<string | null>) =>
      next.value !== prev.value,
  });

  return boxed.value;
}

/**
 * Экземпляр по id или алиасу (или выбранное из него значение). Компонент подписан только на свой экземпляр:
 * запись в другие его не перерисовывает, ссылка стабильна, пока экземпляр не поменялся.
 */
export function useInstance<State extends object>(
  model: InstancesSource<State>,
  id: string | null | undefined,
): State | undefined;
export function useInstance<State extends object, Selected>(
  model: InstancesSource<State>,
  id: string | null | undefined,
  selector: (state: State | undefined) => Selected,
  isEqual?: (next: Selected, prev: Selected) => boolean,
): Selected;
export function useInstance<State extends object, Selected>(
  model: InstancesSource<State>,
  id: string | null | undefined,
  selector: (state: State | undefined) => Selected = identity as (
    state: State | undefined,
  ) => Selected,
  isEqual: (next: Selected, prev: Selected) => boolean = Object.is,
): Selected {
  const realId = useResolvedId({ $aliases: model.$aliases ?? $noAliases }, id);
  // useStoreMap пропускает undefined как «нет обновления» — значение в обёртке
  const boxed = useStoreMap({
    store: model.$instances,
    keys: [realId, selector, isEqual],
    fn: (instances, [key, select]): Boxed<Selected> => ({
      value: select(
        key === null || !Object.hasOwn(instances, key)
          ? undefined
          : instances[key],
      ),
    }),
    updateFilter: (next: Boxed<Selected>, prev: Boxed<Selected>) =>
      !isEqual(next.value, prev.value),
  });

  return boxed.value;
}

const sameIds = (next: string[], prev: string[]) =>
  next.length === prev.length && next.every((id, index) => id === prev[index]);

/** Id экземпляров модели; перерисовывает, только когда меняется их набор или порядок. */
export function useInstanceIds(model: IdsSource): string[] {
  return useStoreMap({
    store: model.$ids,
    keys: [],
    fn: ids => ids,
    updateFilter: (next: string[], prev: string[]) => !sameIds(next, prev),
  });
}

type BoundEvents<Payloads extends Record<string, unknown>> = {
  readonly [K in keyof Payloads]: (
    ...args: InstanceEventParams<Payloads[K]> extends { payload: infer P }
      ? [payload: P]
      : InstanceEventParams<Payloads[K]> extends { payload?: infer P }
        ? unknown extends P
          ? [payload?: undefined]
          : [payload?: P]
        : [payload?: undefined]
  ) => void;
};

/** События экземпляра, привязанные к id и к scope из Provider. */
export function useInstanceEvents<
  State extends object,
  Payloads extends Record<string, unknown>,
>(model: Model<State, Payloads>, id: Ids): BoundEvents<Payloads> {
  const bound = useUnit(model.events) as Record<
    string,
    (params: { id: Ids; payload?: unknown }) => void
  >;

  return useMemo(() => {
    const result: Record<string, (payload?: unknown) => void> = {};

    for (const [action, fire] of Object.entries(bound)) {
      result[action] = payload => fire({ id, payload });
    }

    return result as BoundEvents<Payloads>;
    // id массивом сравниваем по содержимому
  }, [bound, typeof id === 'string' ? id : id.join('\u0000')]);
}

const noIds: string[] = [];

/** Id детей одного родителя (по его id или алиасу); перерисовывает, только когда меняется их набор или порядок. */
export function useChildIds(
  relation: Pick<Child, '$idsByParent'> & Partial<Pick<Child, 'parent'>>,
  parentId: string | null | undefined,
): string[] {
  const realId = useResolvedId(
    relation.parent ?? { $aliases: $noAliases },
    parentId,
  );

  return useStoreMap({
    store: relation.$idsByParent,
    keys: [realId],
    fn: (index, [key]) => (key === null ? noIds : (index[key] ?? noIds)),
    updateFilter: (next: string[], prev: string[]) => !sameIds(next, prev),
  });
}

/**
 * Id экземпляров, которые ссылаются на цель связи `ref`: по id (или алиасу) цели,
 * а для объединения — по ссылке `{ kind, id }`. Перерисовывает, только когда меняется их набор или порядок.
 */
export function useReferrerIds<Models extends UnionModels>(
  relation: Ref<Union<Models>>,
  target: UnionRef<Models> | null | undefined,
): string[];
export function useReferrerIds(
  relation: Ref<ModelLike<any>>,
  target: string | null | undefined,
): string[];
export function useReferrerIds(
  relation: Ref<any>,
  target: string | { kind: string; id: string } | null | undefined,
): string[] {
  const kind =
    typeof target === 'object' && target !== null ? target.kind : null;
  const given = typeof target === 'string' ? target : (target?.id ?? null);
  const members = (value: unknown): Record<string, unknown> =>
    (kind === null
      ? value
      : ((value as Record<string, unknown>)[kind] ?? {})) as Record<
      string,
      unknown
    >;
  const resolved = useStoreMap({
    store: relation.to.$aliases as Store<unknown>,
    keys: [kind, given],
    fn: (aliases, [, id]): Boxed<string | null> => ({
      value:
        id === null
          ? null
          : resolveAlias(members(aliases) as Record<string, string>, id),
    }),
    updateFilter: (next: Boxed<string | null>, prev: Boxed<string | null>) =>
      next.value !== prev.value,
  });

  return useStoreMap({
    store: relation.$idsByTarget as Store<unknown>,
    keys: [kind, resolved.value],
    fn: (index, [, id]) => {
      const byId = members(index) as Referrers;

      return id === null || !Object.hasOwn(byId, id) ? noIds : byId[id]!;
    },
    updateFilter: (next: string[], prev: string[]) => !sameIds(next, prev),
  });
}

/**
 * Вычисляемое значение одного экземпляра — по id или алиасу. Подписан только на своё
 * значение: пока оно то же, компонент не перерисовывается.
 */
export function useComputed<Result>(
  value: Computed<Result>,
  id: string | null | undefined,
): Result | undefined {
  const realId = useResolvedId(value, id);
  const boxed = useStoreMap({
    store: value.$instances,
    keys: [realId],
    fn: (instances, [key]): Boxed<Result | undefined> => ({
      value:
        key !== null && Object.hasOwn(instances, key)
          ? instances[key]
          : undefined,
    }),
    updateFilter: (
      next: Boxed<Result | undefined>,
      prev: Boxed<Result | undefined>,
    ) => next.value !== prev.value,
  });

  return boxed.value;
}

/** Идёт ли работа задачи над экземпляром — по id или алиасу. */
export function useTaskPending(
  target: Pick<Task<any, any, any>, '$pending' | '$aliases'>,
  id: string | null | undefined,
): boolean {
  const realId = useResolvedId(target, id);

  return useStoreMap({
    store: target.$pending,
    keys: [realId],
    fn: (pending, [key]) => key !== null && Object.hasOwn(pending, key),
  });
}

/** Экземпляр объединения вместе с ключом его модели: по `kind` сужается тип `state`. */
export type UnionInstance<Models extends UnionModels> = {
  [K in keyof Models & string]: {
    kind: K;
    id: string;
    state: UnionInstances<Models>[K][string];
  };
}[keyof Models & string];

/**
 * Экземпляр по ссылке `{ kind, id }`; id может быть алиасом, в результате — настоящий id.
 * Подписан только на свой экземпляр, результат сохраняет ссылку, пока экземпляр не поменялся.
 */
export function useUnionInstance<Models extends UnionModels>(
  union: Union<Models>,
  ref: UnionRef<Models> | null | undefined,
): UnionInstance<Models> | undefined {
  const kind = ref?.kind ?? null;
  const given = ref?.id ?? null;
  const resolved = useStoreMap({
    store: union.$aliases,
    keys: [kind, given],
    fn: (aliases, [currentKind, currentId]): Boxed<string | null> => ({
      value:
        currentKind === null || currentId === null
          ? null
          : resolveAlias(
              (aliases[currentKind] as Record<string, string> | undefined) ??
                {},
              currentId,
            ),
    }),
    updateFilter: (next: Boxed<string | null>, prev: Boxed<string | null>) =>
      next.value !== prev.value,
  });
  const id = resolved.value;
  const boxed = useStoreMap({
    store: union.$instances,
    keys: [kind, id],
    fn: (instances, [currentKind, currentId]): Boxed<unknown> => ({
      value: readMember(
        currentKind === null
          ? undefined
          : (instances[currentKind] as Instances<object> | undefined),
        currentId,
      ),
    }),
    updateFilter: (next: Boxed<unknown>, prev: Boxed<unknown>) =>
      next.value !== prev.value,
  });
  const state = boxed.value;

  return useMemo(
    () =>
      kind === null || id === null || state === undefined
        ? undefined
        : ({ kind, id, state } as UnionInstance<Models>),
    [kind, id, state],
  );
}

// Значения могут оказаться не массивами, если между рендерами сменился вид запроса
// (например, убрали селектор): тогда они считаются разными.
const sameItems = (next: unknown, prev: unknown) =>
  Array.isArray(next) &&
  Array.isArray(prev) &&
  next.length === prev.length &&
  next.every((item, index) => item === prev[index]);

const readMember = (
  instances: Instances<object> | undefined,
  id: string | null,
): object | undefined =>
  instances === undefined || id === null || !Object.hasOwn(instances, id)
    ? undefined
    : instances[id];

/**
 * Дети одного родителя (или выбранное из них значение — сумма, счётчик).
 * Без селектора массив сохраняет ссылку, пока не поменялся ни один ребёнок;
 * с селектором перерисовка происходит только при смене выбранного значения.
 */
export function useChildren<State extends object>(
  relation: Child<State>,
  parentId: string | null | undefined,
): State[];
export function useChildren<State extends object, Selected>(
  relation: Child<State>,
  parentId: string | null | undefined,
  selector: (children: State[]) => Selected,
  isEqual?: (next: Selected, prev: Selected) => boolean,
): Selected;
export function useChildren<State extends object, Selected>(
  relation: Child<State>,
  parentId: string | null | undefined,
  selector?: (children: State[]) => Selected,
  isEqual?: (next: Selected, prev: Selected) => boolean,
): Selected | State[] {
  const ids = useChildIds(relation, parentId);
  const boxed = useStoreMap({
    store: relation.model.$instances,
    keys: [ids, selector, isEqual],
    fn: (instances, [currentIds, select]): Boxed<Selected | State[]> => {
      const children = currentIds.flatMap(id => {
        const child = instances[id];

        return child === undefined ? [] : [child];
      });

      return { value: select ? select(children) : children };
    },
    updateFilter: (
      next: Boxed<Selected | State[]>,
      prev: Boxed<Selected | State[]>,
    ) => {
      if (selector) {
        return !(isEqual ?? Object.is)(
          next.value as Selected,
          prev.value as Selected,
        );
      }

      return !sameItems(next.value as State[], prev.value as State[]);
    },
  });

  return boxed.value;
}

/** Описание данных о детях для `useModel`: сами дети или выбранное из них значение. */
export interface ChildrenSpec<State extends object, Selected> {
  readonly '~kind': 'children';
  readonly relation: Child<State>;
  readonly selector: ((children: State[]) => Selected) | undefined;
  readonly isEqual: ((next: Selected, prev: Selected) => boolean) | undefined;
}

/**
 * Для `useModel`: дети экземпляра (или выбранное из них значение — сумма, счётчик).
 * Сама связь без `childrenOf` даёт только id детей.
 */
export function childrenOf<State extends object>(
  relation: Child<State>,
): ChildrenSpec<State, State[]>;
export function childrenOf<State extends object, Selected>(
  relation: Child<State>,
  selector: (children: State[]) => Selected,
  isEqual?: (next: Selected, prev: Selected) => boolean,
): ChildrenSpec<State, Selected>;
export function childrenOf<State extends object, Selected>(
  relation: Child<State>,
  selector?: (children: State[]) => Selected,
  isEqual?: (next: Selected, prev: Selected) => boolean,
): ChildrenSpec<State, Selected> {
  return { '~kind': 'children', relation, selector, isEqual };
}

type RelatedSpec = Child<any> | ChildrenSpec<any, any> | Computed<any>;

/** Имена, занятые самим `useModel`: связям их давать нельзя. */
type ReservedKeys = 'id' | 'exists' | 'state' | 'events' | 'update' | 'remove';

type RelatedValues<Related> = {
  readonly [K in keyof Related]: Related[K] extends ChildrenSpec<
    any,
    infer Selected
  >
    ? Selected
    : Related[K] extends Computed<infer Result>
      ? Result | undefined
      : string[];
};

export interface ModelView<
  State extends object,
  Payloads extends Record<string, unknown>,
> {
  /** Настоящий id экземпляра (если передан алиас — id, на который он указывает). */
  readonly id: string | null;
  readonly exists: boolean;
  readonly state: State | undefined;
  /** События экземпляра, привязанные к его id. */
  readonly events: BoundEvents<Payloads>;
  readonly update: (data: Partial<State> | ((state: State) => State)) => void;
  readonly remove: () => void;
}

const isChildrenSpec = (spec: RelatedSpec): spec is ChildrenSpec<any, any> =>
  '~kind' in spec && spec['~kind'] === 'children';

const isComputed = (spec: RelatedSpec): spec is Computed<any> =>
  '~kind' in spec && spec['~kind'] === 'computed';

// Для вычисляемого значения дети не нужны, но набор хуков должен остаться тем же.
const noChildren: Pick<Child, '$idsByParent'> = {
  $idsByParent: createStore<Record<string, string[]>>(
    {},
    { serialize: 'ignore' },
  ),
};
const $nothing = createStore<Instances<object>>({}, { serialize: 'ignore' });

// Одно значение из связи: id детей, сами дети или выбранное из них.
// Набор хуков одинаков для всех вариантов — вид связи может меняться между рендерами.
function useRelated(spec: RelatedSpec, parentId: string | null): unknown {
  const own = isComputed(spec);
  const full = isChildrenSpec(spec);
  const relation: Child<any> | undefined = own
    ? undefined
    : full
      ? spec.relation
      : spec;
  const selector = full ? spec.selector : undefined;
  const isEqual = full ? spec.isEqual : undefined;
  const ids = useChildIds(relation ?? noChildren, parentId);
  const boxed = useStoreMap({
    store: (own
      ? spec.$instances
      : (relation?.model.$instances ?? $nothing)) as Store<Instances<object>>,
    keys: [ids, full, selector, isEqual, own, parentId],
    fn: (
      instances,
      [currentIds, withChildren, select, , computedValue, id],
    ): Boxed<unknown> => {
      // Вычисляемое значение самого экземпляра.
      if (computedValue) {
        return {
          value:
            id !== null && Object.hasOwn(instances, id)
              ? instances[id]
              : undefined,
        };
      }

      if (!withChildren) {
        return { value: currentIds };
      }

      const children = currentIds.flatMap(id => {
        const item = instances[id];

        return item === undefined ? [] : [item];
      });

      return { value: select ? select(children) : children };
    },
    updateFilter: (next: Boxed<unknown>, prev: Boxed<unknown>) => {
      if (own || !full) {
        return next.value !== prev.value;
      }

      return selector
        ? !(isEqual ?? Object.is)(next.value, prev.value)
        : !sameItems(next.value as unknown[], prev.value as unknown[]);
    },
  });

  return boxed.value;
}

const noRelated: Record<string, RelatedSpec> = {};

type BoundFrom<Events> = {
  readonly [K in keyof Events]: Events[K] extends EventCallable<infer Params>
    ? Params extends { payload: infer Payload }
      ? (payload: Payload) => void
      : Params extends { payload?: infer Payload }
        ? unknown extends Payload
          ? (payload?: undefined) => void
          : (payload?: Payload) => void
        : (payload?: undefined) => void
    : never;
};

type MemberState<Member> =
  Member extends ModelLike<infer State> ? State : never;

/** Экземпляр объединения со всем, что нужно компоненту; по `kind` сужаются `state` и `events`. */
export type UnionModelView<Models extends UnionModels> = {
  [K in keyof Models & string]: {
    readonly kind: K;
    /** Настоящий id экземпляра. */
    readonly id: string;
    readonly state: MemberState<Models[K]>;
    /** События модели этого вида, привязанные к id. */
    readonly events: Models[K] extends { readonly events: infer Events }
      ? BoundFrom<Events>
      : Record<never, never>;
    readonly update: (
      data:
        | Partial<MemberState<Models[K]>>
        | ((state: MemberState<Models[K]>) => MemberState<Models[K]>),
    ) => void;
    readonly remove: () => void;
  };
}[keyof Models & string];

const separator = '\u0000';

function useUnionModel<Models extends UnionModels>(
  union: Union<Models>,
  ref: UnionRef<Models> | null | undefined,
): UnionModelView<Models> | undefined {
  const instance = useUnionInstance(union, ref);
  // События всех моделей объединения одним плоским набором: число хуков не зависит от вида.
  const shape = useMemo(() => {
    const units: Record<string, EventCallable<any>> = {};

    for (const [kind, member] of Object.entries(union.models)) {
      units[`update${separator}${kind}`] = member.update;
      units[`delete${separator}${kind}`] = member.delete;

      const events =
        (member as { events?: Record<string, EventCallable<any>> }).events ??
        {};

      for (const [action, event] of Object.entries(events)) {
        units[`event${separator}${kind}${separator}${action}`] = event;
      }
    }

    return units;
  }, [union]);
  const bound = useUnit(shape) as Record<string, (params: unknown) => void>;
  const kind = instance?.kind;
  const id = instance?.id;

  const actions = useMemo(() => {
    if (kind === undefined || id === undefined) {
      return undefined;
    }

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
  }, [bound, kind, id]);

  return useMemo(
    () =>
      instance === undefined || actions === undefined
        ? undefined
        : ({ ...instance, ...actions } as unknown as UnionModelView<Models>),
    [instance, actions],
  );
}

/**
 * Экземпляр объединения по ссылке `{ kind, id }`: состояние, события своей модели, запись и удаление.
 * `undefined`, если экземпляра нет.
 */
export function useModel<Models extends UnionModels>(
  union: Union<Models>,
  ref: UnionRef<Models> | null | undefined,
): UnionModelView<Models> | undefined;
/**
 * Всё про один экземпляр одним хуком: состояние, события, запись и — по желанию — его дети.
 *
 * ```tsx
 * const todo = useModel(Todos, id, {
 *   subtaskIds: subtasks,
 *   done: childrenOf(subtasks, countCompleted),
 * });
 *
 * todo.state?.title; todo.events.toggled(); todo.remove();
 * todo.subtaskIds; todo.done;
 * ```
 *
 * Id может быть алиасом. Компонент перерисовывается, когда меняется сам экземпляр
 * или запрошенное из связей. Набор ключей в `related` должен быть постоянным.
 */
export function useModel<
  State extends object,
  Payloads extends Record<string, unknown>,
  Related extends Record<string, RelatedSpec> = Record<never, RelatedSpec>,
>(
  model: Model<State, Payloads>,
  id: string | null | undefined,
  related?: Related & { readonly [K in ReservedKeys]?: never },
): ModelView<State, Payloads> & RelatedValues<Related>;
export function useModel(
  target: Model<any, any> | Union<any>,
  idOrRef: unknown,
  related?: Record<string, RelatedSpec>,
): unknown {
  // Вид первого аргумента в одном месте вызова не меняется, так что набор хуков постоянен.
  if ('~kind' in target) {
    return useUnionModel(target, idOrRef as UnionRef<any> | null | undefined);
  }

  return useSingleModel(target, idOrRef as string | null | undefined, related);
}

function useSingleModel<
  State extends object,
  Payloads extends Record<string, unknown>,
  Related extends Record<string, RelatedSpec> = Record<never, RelatedSpec>,
>(
  model: Model<State, Payloads>,
  id: string | null | undefined,
  related?: Related,
): ModelView<State, Payloads> & RelatedValues<Related> {
  const given = id ?? null;
  const realId = useResolvedId(model, given);
  const state = useInstance(model, realId);
  const bound = useUnit(model.events) as Record<
    string,
    (params: { id: Ids; payload?: unknown }) => void
  >;
  const { update, remove } = useUnit({
    update: model.update,
    remove: model.delete,
  });

  const specs: Record<string, RelatedSpec> = related ?? noRelated;
  const keys = Object.keys(specs);
  const values: unknown[] = [];

  // Число хуков равно числу ключей — поэтому их набор должен быть постоянным.
  for (const key of keys) {
    values.push(useRelated(specs[key]!, realId));
  }

  // Действия не зависят от состояния: их ссылки стабильны, пока не сменился id.
  const actions = useMemo(() => {
    const events: Record<string, (payload?: unknown) => void> = {};

    for (const [action, fire] of Object.entries(bound)) {
      events[action] = payload => {
        if (realId !== null) {
          fire({ id: realId, payload });
        }
      };
    }

    return {
      events: events as BoundEvents<Payloads>,
      update: (data: Partial<State> | ((state: State) => State)) => {
        if (realId !== null) {
          update({ id: realId, data });
        }
      },
      remove: () => {
        if (realId !== null) {
          remove(realId);
        }
      },
    };
  }, [bound, update, remove, realId]);

  return useMemo(
    () => {
      const view: Record<string, unknown> = {
        id: realId,
        exists: state !== undefined,
        state,
        ...actions,
      };

      keys.forEach((key, index) => {
        view[key] = values[index];
      });

      return view as unknown as ModelView<State, Payloads> &
        RelatedValues<Related>;
    },
    // Ключи и значения связей сравниваем по содержимому
    [realId, state, actions, keys.join('\u0000'), ...values],
  );
}
