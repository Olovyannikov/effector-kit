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
