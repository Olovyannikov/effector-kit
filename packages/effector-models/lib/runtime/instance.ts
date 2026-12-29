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
import type { Context, Failure, Shape } from './types';
import type { State, Packet } from './facade';
import { descendant, trackDescendant, type Saved } from './snapshot';
import type { Owner } from './environment';

type Change = { key: string | null; value: unknown };
export type Notice = Change & { id: string; token: symbol };
export type Instance = ReturnType<typeof build>;

// Parent stores are seeded before the child descriptions run. Reserve each
// referenced controller within this activation, never on a shared snapshot.
export class Preparation {
  private failure?: Failure;
  private readonly regions = new Map<AbortSignal, Node>();
  private readonly controllers = new Map<Saved, AbortController>();
  private readonly pending = new Map<AbortSignal, Set<AbortController>>();
  private readonly originals = new Map<AbortSignal, Saved>();

  // A sibling can trigger activation through a separate Effector launch.
  // Keep the first failure on the same batch whose subscriptions we closed.
  fail(owner: Owner | undefined, id: string, error: unknown): Failure {
    if (this.failure) return this.failure;
    const path: { model: string; id: string }[] = [];
    while (owner && owner.slot.preparing === this) {
      path.unshift({ model: owner.key ?? owner.name ?? '', id });
      id = owner.slot.id;
      owner = owner.env.owner;
    }
    this.failure = { id, path, error };
    return this.failure;
  }

  throwIfFailed(): void {
    if (this.failure) throw this.failure.error;
  }

  controller(
    region: Node,
    id: string,
    owner?: Owner,
    saved?: Saved,
  ): AbortController {
    // A cold delete copies each row on the path to the removed child.
    // Resolve reservations against the original tree for this activation.
    const parent = owner && this.originals.get(owner.slot.controller.signal);
    const row =
      saved && parent && owner?.name
        ? (descendant(parent, [[owner.name, id]]) ?? saved)
        : saved;
    const controller =
      (row && this.controllers.get(row)) ?? new AbortController();
    if (row) {
      this.controllers.set(row, controller);
      this.originals.set(controller.signal, row);
    }
    this.regions.set(controller.signal, region);
    return controller;
  }

  owners(ancestors: AbortSignal[]): AbortSignal[] {
    const row = this.originals.get(ancestors[0]!);
    if (!row?.descendants) return ancestors;
    const children = row.descendants.map((path, index) => {
      const relative = row.relatives?.[index];
      // A sibling may still be waiting for its turn when this row starts.
      // Only their shared root can retire an unused sibling reservation.
      const owners = relative ? ancestors.slice(-1) : ancestors;
      const owner = owners[0]!;
      const child = descendant(this.originals.get(owner)!, relative ?? path);
      if (!child) return trackDescendant(AbortSignal.abort(), owners);
      const controller = this.controllers.get(child) ?? new AbortController();
      this.controllers.set(child, controller);
      if (!this.regions.has(controller.signal)) {
        const waiting = this.pending.get(owner) ?? new Set();
        waiting.add(controller);
        this.pending.set(owner, waiting);
      }
      return trackDescendant(controller.signal, owners);
    });
    return [...ancestors, ...children];
  }

  // A sibling's restored handler can delete a saved child before it starts.
  // At this point every surviving descendant has claimed its controller.
  finishChildren(signal: AbortSignal): void {
    const waiting = this.pending.get(signal);
    if (!waiting) return;
    this.pending.delete(signal);
    for (const controller of waiting)
      if (!this.regions.has(controller.signal)) controller.abort();
  }

  close(): void {
    // An abort listener may fire a shared clock in this very fork. Detach
    // the whole failed batch while leaving previously committed rows live.
    for (const [signal, region] of this.regions) {
      closeWrites(signal, region);
    }
    // Built instances abort during rollback. No slot owns unused reservations.
    for (const owner of this.pending.keys()) this.finishChildren(owner);
    this.regions.clear();
    this.controllers.clear();
    this.originals.clear();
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
  owner?: Owner,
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
  const ancestors = owner?.slot.signals ?? [];
  const controller = preparing.controller(region, id, owner, saved);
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
      seed(region, scope, inputs, saved, preparing.owners(signals));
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
