import { useStoreMap, useUnit } from 'effector-react';
import { useMemo } from 'react';

import { createStore, type Store } from 'effector';

import {
  type Ids,
  type InstanceEventParams,
  type Instances,
  type Model,
  resolveAlias,
} from './model';
import type {
  Child,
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
      value: select(key === null ? undefined : instances[key]),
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
      value:
        currentKind === null || currentId === null
          ? undefined
          : (instances[currentKind] as Instances<object> | undefined)?.[
              currentId
            ],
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

const sameItems = <T>(next: readonly T[], prev: readonly T[]) =>
  next.length === prev.length &&
  next.every((item, index) => item === prev[index]);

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

type RelatedSpec = Child<any> | ChildrenSpec<any, any>;

/** Имена, занятые самим `useModel`: связям их давать нельзя. */
type ReservedKeys = 'id' | 'exists' | 'state' | 'events' | 'update' | 'remove';

type RelatedValues<Related> = {
  readonly [K in keyof Related]: Related[K] extends ChildrenSpec<
    any,
    infer Selected
  >
    ? Selected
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
  '~kind' in spec;

// Одно значение из связи: id детей, сами дети или выбранное из них.
// Набор хуков одинаков для всех вариантов — вид связи может меняться между рендерами.
function useRelated(spec: RelatedSpec, parentId: string | null): unknown {
  const full = isChildrenSpec(spec);
  const relation: Child<any> = full ? spec.relation : spec;
  const selector = full ? spec.selector : undefined;
  const isEqual = full ? spec.isEqual : undefined;
  const ids = useChildIds(relation, parentId);
  const boxed = useStoreMap({
    store: relation.model.$instances as Store<Instances<object>>,
    keys: [ids, full, selector, isEqual],
    fn: (instances, [currentIds, withChildren, select]): Boxed<unknown> => {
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
      if (!full) {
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
