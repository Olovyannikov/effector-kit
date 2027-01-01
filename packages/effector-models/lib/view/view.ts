import { lifetimeStore } from '../model/runtime/lifetime';
import {
  createEvent,
  type Effect,
  type EventCallable,
  type Store,
} from 'effector';
import type { ObjectModel } from '../model/object';
import type { ModelMembers, ModelUnion } from '../model/relations';
import { internal } from '../model/model';
import { canAccessInterface, listen } from '../model/effector/graph';
import { commandNames } from '../model/runtime/facade';
import type { Row } from '../model/runtime/types';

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
  readonly [K in keyof P]: (payload: P[K]) => void;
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

type Call = {
  source: Source;
  owner: object;
  kind: string | undefined;
  token: symbol;
  execute: (id: string) => void;
};
// Resolve identity in the provider's scope immediately before the public
// attempt. A stale callback must not even launch the model command.
export const invoke: EventCallable<Call> = createEvent<Call>();
listen(invoke, ({ source, owner, kind, token, execute }, scope) => {
  // A union can close while the selected member and its token are still live.
  if (!canAccessInterface(owner, scope)) return;
  const $lookup = lifetimeStore(source.instances.$state);
  // eslint-disable-next-line effector/no-getState
  const lookup = scope ? scope.getState($lookup) : $lookup.getState();
  const current = lookup(kind)?.addresses.get(token);
  if (current !== undefined) execute(current);
});

export function commands(
  source: Source,
  id: string,
  kind: string | undefined,
  token: symbol,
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
  const run = (execute: (id: string) => void, owner: object = source) =>
    send({ source, owner, kind, token, execute });
  const bound = Object.fromEntries(
    keys.map(key => {
      // Inherited object commands keep their declaring owner. Union
      // callbacks additionally depend on the lifetime of the union.
      const command = Reflect.get(model, key);
      const owner = data && kind === undefined ? command : source;
      return [
        key,
        (payload: unknown) => run(id => command({ id, payload }), owner),
      ];
    }),
  );
  const instance = {
    id,
    reset: () => run(id => Reflect.get(instances, 'reset')(id)),
    delete: () => run(id => Reflect.get(instances, 'delete')(id)),
  };
  if (!data) return { ...bound, instance };
  return {
    ...bound,
    ...(kind === undefined ? {} : { kind }),
    instance: {
      ...instance,
      update: (payload: unknown) =>
        run(id => Reflect.get(instances, 'update')({ id, payload })),
      rename: (to: string) =>
        run(id => Reflect.get(instances, 'rename')({ from: id, to })),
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
