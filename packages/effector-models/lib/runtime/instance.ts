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
import { descendant, trackDescendant, type Saved } from './snapshot';
import { unbindSubscriptions } from './subscriptions';

type Change = { key: string | null; value: unknown };
export type Notice = Change & { id: string; token: symbol };
export type Instance = ReturnType<typeof build>;

// Parent stores are seeded before the child descriptions run. Reserve each
// referenced controller within this activation, never on a shared snapshot.
export class Preparation {
  private readonly regions = new Map<AbortSignal, Node>();
  private readonly reserved = new Map<Saved, AbortController>();

  controller(region: Node, row?: Saved): AbortController {
    const controller = (row && this.reserved.get(row)) ?? new AbortController();
    if (row) this.reserved.delete(row);
    this.regions.set(controller.signal, region);
    return controller;
  }

  owners(row: Saved, ancestors: AbortSignal[]): AbortSignal[] {
    if (!row.descendants) return ancestors;
    const children = row.descendants.map(path => {
      const child = descendant(row, path);
      if (!child) return trackDescendant(AbortSignal.abort(), ancestors);
      const controller = this.reserved.get(child) ?? new AbortController();
      this.reserved.set(child, controller);
      return trackDescendant(controller.signal, ancestors);
    });
    return [...ancestors, ...children];
  }

  // A sibling's restored handler can delete a saved child before it starts.
  // At this point every surviving descendant has claimed its controller.
  finishChildren(row: Saved): void {
    if (!this.reserved.size || !row.descendants) return;
    for (const path of row.descendants) {
      const child = descendant(row, path);
      if (!child) continue;
      const controller = this.reserved.get(child);
      if (!controller) continue;
      this.reserved.delete(child);
      controller.abort();
    }
  }

  close(): void {
    // An abort listener may fire a shared clock in this very fork. Detach
    // the whole failed batch while leaving previously committed rows live.
    for (const [signal, region] of this.regions) {
      closeWrites(signal);
      unbindSubscriptions(region);
    }
    this.regions.clear();
    // Built instances abort during rollback. No slot owns unused reservations.
    for (const controller of this.reserved.values()) controller.abort();
    this.reserved.clear();
  }
}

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
  preparing: Preparation,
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
  const controller = preparing.controller(region, saved);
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
    trackDescendant(controller.signal, ancestors);
    // Ignored subtrees still inherit the nearest persisted owners.
    const signals = persist ? [controller.signal, ...ancestors] : ancestors;
    const { schema, inputs } = prepare(
      region,
      scope,
      fields,
      nested,
      persist ? signals : [],
    );
    if (scope && saved !== undefined)
      seed(region, scope, inputs, saved, preparing.owners(saved, signals));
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
    // A description can throw before prepare isolates its external links.
    // Detach them before any synchronous abort listener can fire a clock.
    dispose(region, scope);
    preparing.close();
    controller.abort();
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
