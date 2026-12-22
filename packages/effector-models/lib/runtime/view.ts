import { createEvent, type Effect, type EventCallable } from 'effector';
import { listen } from './graph';
import { commandNames } from './facade';
import type { Row } from './types';

export type View<A> = Row<A> & {
  [
    K in keyof A as A[K] extends EventCallable<any> | Effect<any, any, any>
      ? K
      : never
  ]: A[K] extends EventCallable<infer P> | Effect<infer P, any, any>
    ? (payload: P) => void
    : never;
};

type Call = { model: object; key: string; id: string; payload: unknown };
// The hook always binds the same event, even before the interface is known.
// Calling the actual command here also preserves its public attempt event.
export const invoke: EventCallable<Call> = createEvent<Call>();
listen(invoke, ({ model, key, id, payload }) =>
  Reflect.get(model, key)({ id, payload }),
);

export function commands(
  model: object,
  id: string,
  send: (call: Call) => void,
): object {
  return Object.fromEntries(
    commandNames(model).map(key => [
      key,
      (payload: unknown) => send({ model, key, id, payload }),
    ]),
  );
}

export function select<T>(
  state: Record<string, T>,
  id: string | null,
): T | null {
  return id !== null && Object.hasOwn(state, id) ? state[id]! : null;
}
