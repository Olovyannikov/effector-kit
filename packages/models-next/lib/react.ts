import { useStoreMap, useUnit } from 'effector-react';
import { useMemo } from 'react';

import type { Store } from 'effector';

import type { Ids, InstanceEventParams, Instances, Model } from './model';

/** Хукам чтения нужна только часть модели — подходит любая модель с этими сторами. */
type InstancesSource<State> = { readonly $instances: Store<Instances<State>> };
type IdsSource = { readonly $ids: Store<string[]> };

interface Boxed<T> {
  value: T;
}

const identity = <T>(value: T): T => value;

/**
 * Экземпляр по id (или выбранное из него значение). Компонент подписан только на свой экземпляр:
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
  // useStoreMap пропускает undefined как «нет обновления» — значение в обёртке
  const boxed = useStoreMap({
    store: model.$instances,
    keys: [id ?? null, selector, isEqual],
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
