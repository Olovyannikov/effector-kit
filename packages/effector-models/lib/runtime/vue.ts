import { useUnit } from 'effector-vue/composition';
import {
  computed,
  toValue,
  type ComputedRef,
  type MaybeRefOrGetter,
} from 'vue';
import { commands, invoke, select, type View } from './view';
import type { Model } from './types';

export function useModel<C, A>(
  model: Model<C, A>,
  id: MaybeRefOrGetter<string | null | undefined>,
): ComputedRef<View<A> | null> {
  const rows = useUnit(model.instances.$state);
  const send = useUnit(invoke);
  const state = computed(() => select(rows.value, toValue(id) ?? null));
  const active = computed(() =>
    state.value === null ? null : (toValue(id) ?? null),
  );
  const bound = computed(() =>
    active.value === null ? {} : commands(model, active.value, send),
  );
  return computed(() =>
    state.value === null
      ? null
      : ({ ...state.value, ...bound.value } as View<A>),
  );
}
