import { lifetimeStore, tokenFor } from '../../model/runtime/lifetime';
import { useUnit } from 'effector-vue/composition';
import {
  computed,
  toValue,
  type ComputedRef,
  type MaybeRefOrGetter,
} from 'vue';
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

export function useModel<M extends ModelMembers>(
  model: ModelUnion<M>,
  address: MaybeRefOrGetter<UnionRef<M> | null | undefined>,
  options?: { forceScope?: boolean },
): ComputedRef<UnionView<M> | null>;
export function useModel<S extends object, P extends Record<string, unknown>>(
  model: ObjectModel<S, P>,
  address: MaybeRefOrGetter<string | null | undefined>,
  options?: { forceScope?: boolean },
): ComputedRef<ObjectView<S, P> | null>;
export function useModel<C, A>(
  model: Model<C, A>,
  address: MaybeRefOrGetter<string | null | undefined>,
  options?: { forceScope?: boolean },
): ComputedRef<View<A> | null>;
export function useModel(
  model: Source,
  address: MaybeRefOrGetter<Address>,
  options?: { forceScope?: boolean },
): ComputedRef<object | null> {
  const rows = useUnit(model.instances.$state, options);
  const send = useUnit(invoke, options);
  const current = computed(() => toValue(address));
  const id = computed(() => idOf(model, current.value));
  const kind = computed(() => kindOf(current.value));
  const state = computed(() => select(rows.value, id.value, kind.value));
  const lookup = useUnit(lifetimeStore(model.instances.$state), options);
  const token = computed(() => tokenFor(lookup.value, id.value, kind.value));
  const bound = computed(() =>
    token.value === null
      ? {}
      : commands(model, id.value!, kind.value, token.value!, send),
  );
  return computed(() =>
    state.value === null ? null : { ...state.value, ...bound.value },
  );
}
