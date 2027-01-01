import { lifetimeStore, tokenFor } from '../../model/runtime/lifetime';
import { useUnit } from 'effector-solid';
import { createMemo } from 'solid-js';
import type { ModelMembers, ModelUnion, UnionRef } from '../../model/relations';
import type { ObjectModel } from '../../model/object';
import type { UnionView } from '../view';
import {
  commands,
  invoke,
  select,
  idOf,
  kindOf,
  type Source,
  type Address,
  type ObjectView,
  type View,
} from '../view';
import type { Model } from '../../model/runtime/types';
import type { MaybeAccessor } from '.';

export function useModel<M extends ModelMembers>(
  model: ModelUnion<M>,
  address: MaybeAccessor<UnionRef<M> | null | undefined>,
  options?: { forceScope?: boolean },
): () => UnionView<M> | null;
export function useModel<S extends object, P extends Record<string, unknown>>(
  model: ObjectModel<S, P>,
  address: MaybeAccessor<string | null | undefined>,
  options?: { forceScope?: boolean },
): () => ObjectView<S, P> | null;
export function useModel<C, A>(
  model: Model<C, A>,
  address: MaybeAccessor<string | null | undefined>,
  options?: { forceScope?: boolean },
): () => View<A> | null;
export function useModel(
  model: Source,
  address: MaybeAccessor<Address>,
  options?: { forceScope?: boolean },
): () => object | null {
  const rows = useUnit(model.instances.$state, options);
  const send = useUnit(invoke, options);
  const current = createMemo(() =>
    typeof address === 'function' ? address() : address,
  );
  const id = createMemo(() => idOf(model, current()));
  const kind = createMemo(() => kindOf(current()));
  const state = createMemo(() => select(rows(), id(), kind()));
  const lookup = useUnit(lifetimeStore(model.instances.$state), options);
  const token = createMemo(() => tokenFor(lookup(), id(), kind()));
  const bound = createMemo(() =>
    token() === null ? {} : commands(model, id()!, kind(), token()!, send),
  );
  return createMemo(() =>
    state() === null ? null : { ...state(), ...bound() },
  );
}
