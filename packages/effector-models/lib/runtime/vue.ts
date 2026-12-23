import { useUnit } from 'effector-vue/composition';
import {
  computed,
  toValue,
  type ComputedRef,
  type MaybeRefOrGetter,
} from 'vue';
import type { ModelMembers, ModelUnion, UnionRef } from '../relations';
import type { ObjectModel } from '../object';
import type { UnionView } from './view';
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
} from './view';
import type { Model } from './types';

export function useModel<M extends ModelMembers>(
  model: ModelUnion<M>,
  address: MaybeRefOrGetter<UnionRef<M> | null | undefined>,
): ComputedRef<UnionView<M> | null>;
export function useModel<S extends object, P extends Record<string, unknown>>(
  model: ObjectModel<S, P>,
  address: MaybeRefOrGetter<string | null | undefined>,
): ComputedRef<ObjectView<S, P> | null>;
export function useModel<C, A>(
  model: Model<C, A>,
  address: MaybeRefOrGetter<string | null | undefined>,
): ComputedRef<View<A> | null>;
export function useModel(
  model: Source,
  address: MaybeRefOrGetter<Address>,
): ComputedRef<object | null> {
  const rows = useUnit(model.instances.$state);
  const send = useUnit(invoke);
  const current = computed(() => toValue(address));
  const id = computed(() => idOf(model, current.value));
  const kind = computed(() => kindOf(current.value));
  const state = computed(() => select(rows.value, id.value, kind.value));
  const active = computed(() => (state.value === null ? null : id.value));
  const bound = computed(() =>
    active.value === null
      ? {}
      : commands(model, active.value, kind.value, send),
  );
  return computed(() =>
    state.value === null ? null : { ...state.value, ...bound.value },
  );
}
