import {
  createEvent,
  type Effect,
  type EventCallable,
  type Store,
} from 'effector';
import type { ObjectModel } from '../object';
import type { ModelMembers, ModelUnion } from '../relations';
import { internal } from '../model';
import { listen } from './graph';
import { commandNames } from './facade';
import type { Row } from './types';

type Instance = {
  readonly id: string;
  reset(): void;
  delete(): void;
};

export type View<A> = Row<A> & { readonly instance: Instance } & {
  [
    K in keyof A as A[K] extends EventCallable<any> | Effect<any, any, any>
      ? K
      : never
  ]: A[K] extends EventCallable<infer P> | Effect<infer P, any, any>
    ? (payload: P) => void
    : never;
};

export type ObjectView<S, P> = S & {
  readonly [K in keyof P]: (
    payload: unknown extends P[K] ? void : P[K],
  ) => void;
} & {
  readonly instance: Instance & {
    update(payload: Partial<S> | ((state: S) => S)): void;
    rename(to: string): void;
  };
};

export type UnionView<M extends ModelMembers> = {
  [K in keyof M & string]: M[K] extends ObjectModel<infer S, infer P>
    ? { readonly kind: K } & ObjectView<S, P>
    : never;
}[keyof M & string];

export type Source =
  | { instances: { $state: Store<Record<string, object>> } }
  | ModelUnion<ModelMembers>;
export type Address = string | { kind: string; id: string } | null | undefined;

export function idOf(source: Source, address: Address): string | null {
  if ('~kind' in source && source['~kind'] === 'union') {
    return address &&
      typeof address === 'object' &&
      typeof address.kind === 'string'
      ? address.id
      : null;
  }
  return typeof address === 'string' ? address : null;
}
export function kindOf(address: Address): string | undefined {
  return typeof address === 'string' ? undefined : address?.kind;
}

type Call = { model: object; key: string; params: unknown };
// The hook always binds the same event, even before the interface is known.
// Calling the actual command here also preserves its public attempt event.
export const invoke: EventCallable<Call> = createEvent<Call>();
listen(invoke, ({ model, key, params }) => Reflect.get(model, key)(params));

export function commands(
  source: Source,
  id: string,
  kind: string | undefined,
  send: (call: Call) => void,
): object {
  const model =
    kind !== undefined && '~kind' in source && source['~kind'] === 'union'
      ? source.models[kind]!
      : source;
  const instances = model.instances;
  const data = internal in instances;
  const keys = data
    ? Object.keys(model).filter(key => key !== 'api' && key !== 'instances')
    : commandNames(model);
  const bound = Object.fromEntries(
    keys.map(key => [
      key,
      (payload: unknown) => send({ model, key, params: { id, payload } }),
    ]),
  );
  const instance = {
    id,
    reset: () => send({ model: instances, key: 'reset', params: id }),
    delete: () => send({ model: instances, key: 'delete', params: id }),
  };
  if (!data) return { ...bound, instance };
  return {
    ...bound,
    ...(kind === undefined ? {} : { kind }),
    instance: {
      ...instance,
      update: (payload: unknown) =>
        send({ model: instances, key: 'update', params: { id, payload } }),
      rename: (to: string) =>
        send({ model: instances, key: 'rename', params: { from: id, to } }),
    },
  };
}

export function select(
  rows: Record<string, object>,
  id: string | null,
  kind: string | undefined,
): object | null {
  if (id === null) return null;
  if (kind !== undefined) {
    if (!Object.hasOwn(rows, kind)) return null;
    rows = rows[kind] as Record<string, object>;
  }
  return Object.hasOwn(rows, id) ? rows[id]! : null;
}
