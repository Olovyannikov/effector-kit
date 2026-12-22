import { useUnit } from 'effector-solid';
import { createMemo } from 'solid-js';
import { commands, invoke, select, type View } from './view';
import type { Model } from './types';

export function useModel<C, A>(
  model: Model<C, A>,
  id: string | null | undefined | (() => string | null | undefined),
): () => View<A> | null {
  const rows = useUnit(model.instances.$state);
  const send = useUnit(invoke);
  const key = () => (typeof id === 'function' ? id() : id) ?? null;
  const state = createMemo(() => select(rows(), key()));
  const active = createMemo(() => (state() === null ? null : key()));
  const bound = createMemo(() =>
    active() === null ? {} : commands(model, active()!, send),
  );
  return createMemo(() =>
    state() === null ? null : ({ ...state(), ...bound() } as View<A>),
  );
}
