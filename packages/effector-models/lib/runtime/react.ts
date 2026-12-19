import { useStoreMap, useUnit } from 'effector-react';
import { useMemo } from 'react';
import { commands, invoke, select, type View } from './view';
import type { Model } from './types';

export function useModel<C, A>(
  model: Model<C, A>,
  id: string | null | undefined,
): View<A> | null {
  const state = useStoreMap({
    store: model.instances.$state,
    keys: [id ?? null] as const,
    fn: (rows, [key]) => select(rows, key),
  });
  const send = useUnit(invoke);
  const ready = state !== null;
  const bound = useMemo(
    () => (ready && id != null ? commands(model, id, send) : {}),
    [model, id, send, ready],
  );
  return useMemo(
    () => (state === null ? null : ({ ...state, ...bound } as View<A>)),
    [state, bound],
  );
}
