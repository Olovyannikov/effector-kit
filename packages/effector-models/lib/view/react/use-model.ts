import { lifetimeStore, tokenFor } from '../../model/runtime/lifetime';
import type { ModelMembers, ModelUnion, UnionRef } from '../../model/relations';
import type { UnionView } from '../view';
import type { ObjectModel } from '../../model/object';
import { useStoreMap, useUnit } from 'effector-react';
import { useMemo } from 'react';
import {
  commands,
  invoke,
  select,
  idOf,
  kindOf,
  type Address,
  type Source,
  type ObjectView,
  type View,
} from '../view';
import type { Model } from '../../model/runtime/types';

export function useModel<M extends ModelMembers>(
  model: ModelUnion<M>,
  ref: UnionRef<M> | null | undefined,
  options?: { forceScope?: boolean },
): UnionView<M> | null;
export function useModel<S extends object, P extends Record<string, unknown>>(
  model: ObjectModel<S, P>,
  id: string | null | undefined,
  options?: { forceScope?: boolean },
): ObjectView<S, P> | null;
export function useModel<C, A>(
  model: Model<C, A>,
  id: string | null | undefined,
  options?: { forceScope?: boolean },
): View<A> | null;
export function useModel(
  model: Source,
  address: Address,
  options?: { forceScope?: boolean },
): object | null {
  const id = idOf(model, address);
  const kind = kindOf(address);
  const state = useStoreMap({
    store: model.instances.$state,
    keys: [id, kind] as const,
    fn: (rows, [key, member]) => select(rows, key, member),
  });
  const send = useUnit(invoke, options);
  const token = useStoreMap({
    store: lifetimeStore(model.instances.$state),
    keys: [id, kind] as const,
    fn: (lookup, [key, member]) => tokenFor(lookup, key, member),
  });
  const bound = useMemo(
    () => (token && id !== null ? commands(model, id, kind, token, send) : {}),
    [model, id, kind, send, token],
  );
  return useMemo(
    () => (state === null ? null : { ...state, ...bound }),
    [state, bound],
  );
}
