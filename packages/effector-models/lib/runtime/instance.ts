import {
  createEvent,
  createNode,
  createStore,
  is,
  scopeBind,
  withRegion,
  type Node,
  type Scope,
  type Unit,
} from 'effector';
import {
  dispose,
  prepare,
  route,
  seed,
  type Input,
  type Schema,
} from './graph';
import { abortError } from './spawn';
import type { Context, Shape } from './types';
import type { State, Packet } from './facade';
import type { Saved } from './snapshot';

type Change = { key: string | null; value: unknown };
export type Notice = Change & { id: string; token: symbol };
type Waiter = {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
};
export type Instance = ReturnType<typeof build>;

function connect(
  target: Unit<Notice>,
  fields: Shape,
  inputs: Input[],
  schema: Schema,
  id: string,
  token: symbol,
) {
  for (const [key, unit] of Object.entries(fields)) {
    if (schema.get(key) === 'model' || !('kind' in unit) || is.effect(unit))
      continue;
    route(unit, target, value => ({ id, token, key, value }));
  }
  for (const input of inputs) {
    if (input.group === 'private')
      route(input.node, target, value => ({ id, token, key: null, value }));
  }
}

export function build(
  describe: (context: Context<unknown>) => Shape,
  id: string,
  scope: Scope | undefined,
  target: Unit<Notice>,
  nested: Set<object>,
  persist: boolean,
  saved?: Saved,
): {
  id: string;
  token: symbol;
  region: Node;
  schema: Schema;
  fields: Shape;
  controller: AbortController;
  restored: () => void;
  inputs: Input[];
  created: (payload: unknown) => void;
  deleted: () => void;
  waiters: Map<string, Set<Waiter>>;
  published: boolean;
  buffer: Packet[] | null;
  cancel?: (reason: Error) => void;
} {
  const region = createNode();
  const controller = new AbortController();
  const token = Symbol(id);
  try {
    const { fields, created, restored, deleted } = withRegion(region, () => {
      const created = createEvent<unknown>();
      const restored = createEvent();
      const deleted = createEvent();
      const $signal = createStore(controller.signal, {
        serialize: 'ignore',
      }).map(signal => signal);
      const fields = describe({
        id,
        created: created.map(v => v),
        restored: restored.map(() => undefined),
        deleted: deleted.map(() => undefined),
        $signal,
      });
      return { fields, created, restored, deleted };
    });
    const { schema, inputs } = prepare(region, scope, fields, nested, persist);
    if (scope && saved !== undefined) seed(region, scope, inputs, saved);
    withRegion(region, () =>
      connect(target, fields, inputs, schema, id, token),
    );
    return {
      id,
      region,
      controller,
      token,
      schema,
      inputs,
      restored,
      fields,
      created,
      deleted,
      waiters: new Map(),
      published: false,
      buffer: [],
    };
  } catch (error) {
    controller.abort();
    dispose(region, scope);
    throw error;
  }
}

export function read(
  slot: Instance,
  scope: Scope | undefined,
  previous?: State,
): State {
  const row: State = {};
  let changed = !previous;
  for (const [key, unit] of Object.entries(slot.fields)) {
    if (slot.schema.get(key) !== 'store' || !is.store(unit)) continue;
    // The global graph has no Scope. Read all fields at the same commit boundary.
    // eslint-disable-next-line effector/no-getState
    const value = scope ? scope.getState(unit) : unit.getState();
    Object.defineProperty(row, key, { value, enumerable: true });
    if (previous && !Object.is(previous[key], value)) changed = true;
  }
  return changed ? row : previous!;
}

export function stop(slot: Instance): void {
  const reason = abortError();
  slot.controller.abort();
  slot.cancel?.(reason);
  for (const list of slot.waiters.values())
    for (const waiter of list) waiter.reject(reason);
  slot.waiters.clear();
  slot.deleted();
}

export function runView(slot: Instance): Record<string, unknown> {
  const { signal } = slot.controller;
  function check() {
    if (signal.aborted) throw abortError();
  }
  const call = scopeBind((fn: () => unknown) => fn(), { safe: true });
  const instance = {
    id: slot.id,
    signal,
    async call(fn: () => unknown) {
      check();
      return call(fn);
    },
    once(key: string) {
      return new Promise((resolve, reject) => {
        check();
        if (!is.event(slot.fields[key]))
          throw new TypeError('Expected an event: ' + key);
        let list = slot.waiters.get(key);
        if (!list) {
          list = new Set();
          slot.waiters.set(key, list);
        }
        list.add({ resolve, reject });
      });
    },
  };
  const bound: Record<string, unknown> = Object.create(null);
  bound.instance = instance;
  for (const [key, unit] of Object.entries(slot.fields)) {
    if (!('kind' in unit) || is.store(unit) || !is.targetable(unit)) continue;
    const invoke = scopeBind(unit, { safe: true });
    bound[key] = (payload: unknown) => {
      check();
      return invoke(payload);
    };
  }
  return bound;
}
