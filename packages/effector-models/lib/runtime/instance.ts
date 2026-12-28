import {
  createEvent,
  createNode,
  createStore,
  is,
  withRegion,
  type Node,
  type Scope,
  type Unit,
} from 'effector';
import {
  closeWrites,
  dispose,
  prepare,
  route,
  seed,
  withModelRegion,
  type Input,
  type Schema,
} from './graph';
import { abortError } from './errors';
import type { Context, Shape } from './types';
import type { State, Packet } from './facade';
import type { Saved } from './snapshot';

type Change = { key: string | null; value: unknown };
export type Notice = Change & { id: string; token: symbol };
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
    const kind = schema.get(key);
    if ((kind !== 'store' && kind !== 'output') || !('kind' in unit)) continue;
    route(unit, target, value => ({ id, token, key, value }));
  }
  for (const input of inputs) {
    if (input.group === 'private')
      route(input.node, target, value => ({ id, token, key: null, value }));
  }
}

// Keep callbacks stored in the graph independent of build's scope and controller.
function lifecycle<T>() {
  const event = createEvent<T>();
  return [event, event.map(value => value)] as const;
}

export function build(
  describe: (context: Context<unknown>) => Shape,
  id: string,
  scope: Scope | undefined,
  target: Unit<Notice>,
  nested: Set<object>,
  persist: boolean,
  ancestors: AbortSignal[] = [],
  saved?: Saved,
): {
  id: string;
  token: symbol;
  region: Node;
  schema: Schema;
  fields: Shape;
  controller: AbortController;
  signals: AbortSignal[];
  reset: () => void;
  restored: () => void;
  inputs: Input[];
  created: (payload: unknown) => void;
  deleted: () => void;
  buffer: Packet[] | null;
  cancel?: (reason: Error) => void;
} {
  const region = createNode();
  const controller = new AbortController();
  const token = Symbol(id);
  try {
    const { fields, created, restored, reset, deleted } = withModelRegion(
      region,
      {
        scope: scope && new WeakRef(scope),
        signal: new WeakRef(controller.signal),
      },
      () => {
        const [created, onCreate] = lifecycle<unknown>();
        const [restored, onRestore] = lifecycle<void>();
        const [reset, onReset] = lifecycle<void>();
        const [deleted, onDelete] = lifecycle<void>();
        const fields = describe({
          id,
          created: onCreate,
          reset: onReset,
          restored: onRestore,
          deleted: onDelete,
          // sample(Store) reads the initial value directly, before any fork override.
          $signal: createStore(controller.signal, { serialize: 'ignore' }).map(
            signal => signal,
          ),
        });
        return { fields, created, restored, reset, deleted };
      },
    );
    const signals = persist ? [controller.signal, ...ancestors] : [];
    const { schema, inputs } = prepare(region, scope, fields, nested, signals);
    if (scope && saved !== undefined)
      seed(region, scope, inputs, saved, signals);
    withRegion(region, () =>
      connect(target, fields, inputs, schema, id, token),
    );
    return {
      id,
      region,
      controller,
      signals,
      token,
      schema,
      inputs,
      reset,
      restored,
      fields,
      created,
      deleted,
      buffer: [],
    };
  } catch (error) {
    closeWrites(controller.signal);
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
  slot.controller.abort();
  slot.cancel?.(abortError());
  slot.deleted();
}
