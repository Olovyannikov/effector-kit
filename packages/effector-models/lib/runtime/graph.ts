import {
  clearNode,
  createEvent,
  createEffect,
  createNode,
  is,
  launch,
  scopeBind,
  step,
  withRegion,
  type Effect,
  type Event,
  type EventCallable,
  type Node,
  type Store,
  type Scope,
  type Stack,
  type StateRef,
  type Unit,
} from 'effector';
import {
  bindSubscriptions,
  hasBindings,
  unbindSubscriptions,
} from './subscriptions';
import { abortError } from './spawn';
import type { Shape } from './types';
import type { Saved } from './snapshot';

// Effector 23. Scope state and projection lifetimes live here. The subscriptions
// module owns the links between an instance and shared units.
type Fork = Scope & {
  reg: Record<string, unknown>;
  values: { idMap: Record<string, unknown> };
  warnSerializeNodes: Set<Node>;
};
function nodeOf(unit: Unit<unknown>): Node {
  return (unit as Unit<unknown> & { graphite: Node }).graphite;
}

// A derived store has a separate previous value in each fork. Reuse it before
// Effector compares references, without forcing a lazy fork to initialize.
export function reconcile<T>(
  $store: Store<T>,
  merge: (prev: T, next: T) => T,
): Store<T> {
  const node = nodeOf($store);
  const ref: StateRef = node.meta.stateRef;
  node.seq.unshift(
    step.compute({
      pure: true,
      fn: (next, _, stack) => {
        const previous = stack.scope
          ? ((stack.scope as Fork).reg[ref.id] as StateRef | undefined)
          : ref;
        return previous ? merge(previous.current, next) : next;
      },
    }),
  );
  return $store;
}

// Global instances own projections too. External clocks can keep graph nodes
// alive, so the owner keeps only a weak reference to its optional fork.
type ProjectionOwner = {
  scope: WeakRef<Scope> | undefined;
  signal: WeakRef<AbortSignal>;
};
let projectionOwner: ProjectionOwner | undefined;

// Capture the writer's owner once. Extensions and selection commands can be
// declared later, even from the description of another instance.
type Access = (scope: Scope | undefined) => boolean;
export function guardObjectWrites(restore: Event<unknown>): Access | undefined {
  const owner = projectionOwner;
  if (!owner) return;
  const accepts: Access = scope =>
    owner.signal.deref()?.aborted === false &&
    (owner.scope ? !!scope && owner.scope.deref() === scope : !scope);
  // restore writes the snapshot directly, bypassing the reducer queue.
  nodeOf(restore).seq.unshift(
    step.filter({ fn: (_, __, stack) => accepts(stack.scope) }),
  );
  return accepts;
}

export function withModelRegion<T>(
  region: Node,
  owner: ProjectionOwner | undefined,
  create: () => T,
): T {
  const previous = projectionOwner;
  projectionOwner = owner;
  try {
    return withRegion(region, create);
  } finally {
    projectionOwner = previous;
  }
}

// combine reads its inputs at construction. Leave the caller's region in
// place, but never use a fork's rows to initialize a shared binding.
const withGlobalDefaults = scopeBind(<T>(create: () => T) => create(), {
  safe: true,
});

type Project = <T>(create: () => T, region?: 'owner' | 'caller') => T;

export function projectionFactory(): Project {
  // The parent can be prepared before the first withRegion(home, ...) call.
  const home = createNode({ regional: true, meta: { isRegion: true } });
  const owner = projectionOwner;
  return (create, region = 'owner') => {
    if (home.scope === null) throw Error('Model region has been released');
    if (owner?.scope && !owner.scope.deref())
      throw Error('Model scope has been released');
    // A caller can own a new binding or selection, but its source must be live.
    if (region === 'caller' && (!owner || projectionOwner))
      return withGlobalDefaults(create);
    const start = home.family.links.length;
    try {
      return withGlobalDefaults(() => withModelRegion(home, owner, create));
    } finally {
      // Both global and forked instances own routes. Only forks track state refs.
      if (hasBindings(home)) {
        const graph = owned(home, start);
        const ids = stateRefIds.get(home);
        if (ids) trackStateRefs(graph, ids);
        bindSubscriptions(home, graph);
      }
    }
  };
}

// A binding created during an instance description belongs to that caller.
// Only late access to a child needs to re-enter the parent's region.
export function instanceBinding<T, R>(
  create: (id: T) => R,
  inModel: Project,
): (id: T) => R {
  return id => inModel(() => create(id), 'caller');
}

const probe = createNode({
  node: [
    step.compute({
      fn: (receive, _, stack) => receive(stack.scope),
    }),
  ],
});

// Queue the probe in the current traversal so a batch of addFx or spawn
// handlers cannot recursively drain the effect queue. Start inside the probe
// so the first spawn still claims its key before the next handler runs.
export function inScope<T>(
  start: (
    scope: Scope | undefined,
    resolve: (value: T) => void,
    reject: (error: unknown) => void,
  ) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    launch({
      target: probe,
      defer: true,
      params: (scope: Scope | undefined) => {
        try {
          start(scope, resolve, reject);
        } catch (error) {
          reject(error);
        }
      },
    });
  });
}

function owned(region: Node, start = 0) {
  const members = new Set([region]);
  const containers = new Set([region]);
  for (const root of containers) {
    const links = root.family.links;
    for (let i = root === region ? start : 0; i < links.length; i++) {
      const node = links[i]!;
      members.add(node);
      if (node.meta.isRegion || node.meta.type === 'factory')
        containers.add(node);
    }
  }
  return { members, containers };
}

export type Kind = 'model' | 'store' | 'command' | 'effect' | 'output';
export type Schema = Map<string, Kind>;

export type Input = {
  key: string;
  group: 'state' | 'private';
  node: Node;
  codec?: {
    read?: (value: unknown) => unknown;
    write?: (value: unknown) => unknown;
  };
  read: (scope: Scope) => unknown;
};
function readRef(scope: Scope, ref: StateRef) {
  return (scope.getState as unknown as (ref: StateRef) => unknown)(ref);
}

// Effector 23 exposes sample(Store) as a source store. Its initial value
// can include a live signal from this instance or an ancestor. JSON turns
// those signals into {}. Keep the saved data around them intact.
const signals = new WeakSet<object>();

function restoreSignals(
  initial: unknown,
  saved: unknown,
  seen = new WeakSet<object>(),
): unknown {
  if (initial === saved || !initial || typeof initial !== 'object')
    return saved;
  if (signals.has(initial)) return initial;
  if (!saved || typeof saved !== 'object' || seen.has(initial)) return saved;
  seen.add(initial);
  let result = saved;
  for (const key of Object.keys(initial)) {
    const field = Object.getOwnPropertyDescriptor(initial, key);
    const previous = Object.getOwnPropertyDescriptor(saved, key);
    if (!field || !('value' in field) || !previous || !('value' in previous))
      continue;
    const value = restoreSignals(field.value, previous.value, seen);
    if (Object.is(value, previous.value)) continue;
    if (result === saved)
      result = Array.isArray(saved) ? saved.slice() : { ...saved };
    Object.defineProperty(result, key, {
      value,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  seen.delete(initial);
  return result;
}

export function seed(
  region: Node,
  scope: Scope,
  inputs: Input[],
  row: Saved,
): void {
  const fork = scope as Fork;
  if (
    !row ||
    typeof row.state !== 'object' ||
    !row.state ||
    Array.isArray(row.state)
  )
    throw Error('Invalid instance snapshot');
  // Constructing a chain of map/combine inside an active fork can cache
  // intermediate values. Invalidate this unpublished region before decoding.
  const ids = stateRefIds.get(region) ?? localRefs(owned(region).members);
  for (const id of ids) delete fork.reg[id];
  for (const { key, group, node, codec } of inputs) {
    const values = row[group];
    if (!values || !Object.hasOwn(values, key)) continue;
    const ref: StateRef = node.meta.stateRef;
    const raw = values[key];
    fork.values.idMap[ref.id] = codec?.read
      ? codec.read(raw)
      : node.family.owners.some(parent => parent.meta.op === 'sample')
        ? restoreSignals(ref.current, raw)
        : raw;
    try {
      readRef(scope, ref);
    } finally {
      delete fork.values.idMap[ref.id];
    }
  }
}

function collectInputs(
  members: Set<Node>,
  fields: Shape,
  signal: AbortSignal,
): Input[] {
  signals.add(signal);
  const names = new Map<Node, string>();
  for (const [key, unit] of Object.entries(fields)) {
    if ('kind' in unit && is.store(unit) && !names.has(nodeOf(unit)))
      names.set(nodeOf(unit), key);
  }
  const inputs: Input[] = [];
  const privateKeys = new Set<string>();
  for (const node of members) {
    const { op, derived, serialize: codec, stateRef: ref } = node.meta;
    if (op !== 'store' || derived || codec === 'ignore') continue;
    // sample({ source: $signal }) looks like a source store in Effector 23.
    // Its value belongs to this lifetime, including when a plugin assigns a SID.
    if (signals.has(ref.current) && !codec) continue;
    const visible = names.has(node);
    const key = visible ? names.get(node)! : ref.sid;
    if (!key) {
      if (
        (globalThis as { process?: { env?: { NODE_ENV?: string } } }).process
          ?.env?.NODE_ENV !== 'production'
      )
        console.warn(
          'Skipping a private model store without a SID. Give it a sid or serialize: "ignore".',
        );
      continue;
    }
    if (!visible) {
      if (privateKeys.has(key))
        throw Error('Duplicate private store SID: ' + key);
      privateKeys.add(key);
    }
    inputs.push({
      key,
      group: visible ? 'state' : 'private',
      node,
      codec,
      read: scope => readRef(scope, ref),
    });
  }
  return inputs;
}

export function prepare(
  region: Node,
  scope: Scope | undefined,
  fields: Shape,
  nested: Set<object>,
  persist: boolean,
  signal: AbortSignal,
): { schema: Schema; inputs: Input[] } {
  const graph = owned(region);
  const { members, containers } = graph;
  const inputs = persist ? collectInputs(members, fields, signal) : [];
  if (scope) trackStateRefs(graph);
  bindSubscriptions(region, graph, scope);
  const schema: Schema = new Map();
  for (const node of members) {
    if (containers.has(node)) continue;
    // Per-lifetime state is transient. A user SID must not overwrite a neighbour.
    if (node.meta.op === 'store') {
      delete node.meta.storeChange;
      delete node.meta.warnSerialize;
      delete node.meta.stateRef.sid;
    }
  }
  for (const [key, unit] of Object.entries(fields)) {
    if (
      ['instances', 'instance', 'then', 'toJSON', '@@unitShape'].includes(key)
    )
      throw Error('Reserved model field: ' + key);
    if (nested.has(unit)) {
      schema.set(key, 'model');
      continue;
    }
    if (
      !(is.store(unit) || is.effect(unit) || is.event(unit)) ||
      !members.has(nodeOf(unit))
    ) {
      throw Error('Expected a local store, event or effect: ' + key);
    }
    schema.set(
      key,
      is.store(unit)
        ? 'store'
        : is.effect(unit)
          ? 'effect'
          : is.targetable(unit)
            ? 'command'
            : 'output',
    );
  }

  return { schema, inputs };
}

const stateRefIds = new WeakMap<Node, Set<string>>();
const scratch = new Set(['sample', 'perform', 'split', 'guard', 'combine']);

// Remember IDs, not payloads. clearNode can erase the original refs before
// disposal, and nested projection factories can add refs after preparation.
function trackStateRefs(
  graph: ReturnType<typeof owned>,
  ids = new Set<string>(),
) {
  localRefs(graph.members, ids);
  for (const container of graph.containers) stateRefIds.set(container, ids);
}

function localRefs(members: Set<Node>, ids = new Set<string>()) {
  function addScratch(ref?: StateRef & { meta?: unknown }) {
    if (ref && !ref.meta && !ref.sid) ids.add(ref.id);
  }
  for (const node of members) {
    const { op, isCombine, stateRef } = node.meta;
    if (op === 'store' && isCombine) {
      for (const link of node.family.links)
        if (!link.meta.op) addScratch(link.meta.stateRef);
    }
    if (stateRef && (op === 'store' || scratch.has(op))) ids.add(stateRef.id);
    if (!scratch.has(op)) continue;
    for (const cmd of node.seq) {
      if (cmd.type === 'mov' && cmd.data.to === 'store')
        addScratch(cmd.data.target);
    }
  }
  return ids;
}

const allocations = new WeakSet<Node>();

export function createAddFx<P>(
  allocate: (params: P) => Promise<string[]>,
): Effect<P, string[]> {
  const addFx = createEffect(allocate);
  if (projectionOwner) allocations.add(nodeOf(addFx));
  return addFx;
}

// clearNode removes the runner, but Effector still counts calls to the effect.
// Reject direct calls (including allSettled) and stop before the fork counter.
// A graph edge carries a plain payload and has no promise to settle.
const rejectReleased = step.filter({
  fn: (call, _, stack) => {
    if (!stack.parent) call?.req?.rj?.(abortError());
    return false;
  },
});

export function dispose(region: Node, owner?: Scope): void {
  unbindSubscriptions(region);
  // Include lazy projections and partially constructed instances as well.
  const { members } = owned(region);
  const ids = owner && localRefs(members, stateRefIds.get(region));
  clearNode(region, { deep: true });
  for (const node of members)
    if (allocations.has(node)) node.seq.push(rejectReleased);
  if (!ids) return;
  const scope = owner as Fork;
  // Never diff the entire scope. Initializers can also update unrelated stores.
  for (const node of members) scope.warnSerializeNodes.delete(node);
  for (const id of ids) {
    delete scope.reg[id];
    delete scope.values.idMap[id];
  }
}

type Write = { target: Node; params: unknown; applying: Unit<unknown> };
type Batch = {
  writes: Write[];
  notices: { target: Unit<unknown>; params: object }[];
  creationReaders: Set<Node>;
  cursor: number;
  seen: Set<Unit<unknown>>;
  bindings: Map<Unit<unknown>, Map<string, Unit<unknown>[]>>;
};
const boundRoutes = new WeakSet<Node>();
const root = {};
const batches = new WeakMap<object, Batch>();

// A parent write may change a child's selector before the cascade reaches it.
// Visit only declared descendants, at most once even for cyclic relations.
const preparing = new WeakMap<Unit<unknown>, Node>();
const creationClocks = new WeakMap<Unit<unknown>, Node>();
function beforeWrite(applying: Unit<unknown>): Node {
  let clock = preparing.get(applying);
  if (!clock) {
    clock = createNode({
      node: [
        step.filter({
          fn: ({ seen }: Batch) => {
            if (seen.has(applying)) return false;
            seen.add(applying);
            return true;
          },
        }),
      ],
    });
    preparing.set(applying, clock);
  }
  return clock;
}

export function prepareChildren(
  parent: Unit<unknown>,
  child: Unit<unknown>,
): void {
  if (parent === child) return;
  const from = beforeWrite(parent);
  const to = beforeWrite(child);
  createNode({
    parent: [from],
    child: [to],
    family: { owners: [from, to] },
    regional: true,
  });
}

// Advance independently of the reducer so a thrown error cannot block later
// writes. The barrier lets combine consume each update before the next write.
const advance = createNode({
  node: [step.compute({ priority: 'barrier', batch: true, fn: next })],
});
function next(batch: Batch, _: unknown, stack: Stack) {
  const write = batch.writes[batch.cursor++];
  if (write) {
    launch({
      target: [write.target, advance],
      params: [write.params, batch],
      defer: true,
    });
  } else if (batch.creationReaders.size) {
    // Effector 23 orders batched samplers by declaration. A fresh barrier
    // follows even combine links added after the binding was declared.
    const flush = createNode({
      node: [
        step.compute({
          priority: 'sampler',
          batch: true,
          fn: (batch: Batch) => {
            for (const target of batch.creationReaders)
              launch({ target, params: batch, defer: true });
            return batch;
          },
        }),
        step.compute({
          priority: 'barrier',
          fn: (batch, _, stack) => flushRows(batch, stack.scope),
        }),
      ],
    });
    launch({ target: flush, params: batch, defer: true });
  } else flushRows(batch, stack.scope);
}

function flushRows({ notices, bindings }: Batch, scope: Scope | undefined) {
  batches.delete(scope ?? root);
  for (const { target, params } of notices) {
    launch({ target, params, defer: true });
    if (!('id' in params) || typeof params.id !== 'string') continue;
    const listeners = bindings.get(target)?.get(params.id);
    if (!listeners) continue;
    for (const listener of listeners)
      launch({ target: listener, params, defer: true });
  }
}

function schedule(scope: Scope | undefined, write: Write) {
  const key = scope ?? root;
  let batch = batches.get(key);
  if (!batch) {
    batch = {
      writes: [],
      notices: [],
      creationReaders: new Set(),
      cursor: 0,
      seen: new Set(),
      bindings: new Map(),
    };
    batches.set(key, batch);
    launch({ target: advance, params: batch, defer: true });
  }
  batch.writes.push(write);
  const clock = preparing.get(write.applying);
  if (clock && !batch.seen.has(write.applying))
    launch({ target: clock, params: batch, defer: true });
}

// Keep rows in write order, including across models in one cascade.
export function queueRows<T, R extends object>(
  clock: Event<T>,
  rows: (value: T) => readonly R[] | undefined,
  target: EventCallable<R>,
): void {
  createNode({
    parent: [clock],
    regional: true,
    family: { owners: [clock, target] },
    node: [
      step.compute({
        fn: (value, _, stack) => {
          const items = rows(value);
          if (!items) return;
          const batch = batches.get(stack.scope ?? root)!;
          const readers = creationClocks.get(target);
          if (readers) batch.creationReaders.add(readers);
          for (const params of items) batch.notices.push({ target, params });
        },
      }),
    ],
  });
}

// Give each row its own effect step so ordinary samples can consume it
// before the next row. Calling the event here would reenter the scheduler.
export function publish<T>(source: Event<T>): Event<T> {
  const event = source.map(value => value);
  nodeOf(event).seq.unshift(step.run({ fn: value => value }));
  return event;
}

// Each binding contributes one id to the index for this command. Deletions
// read before the first write. Creations wait for derived selectors to settle.
export function followSelection<R extends { id: string }, T>(
  source: Event<R>,
  $id: Store<string | null>,
  select: (row: R) => T,
  beforeApplying?: Unit<unknown>,
): Event<T> {
  let clock = beforeApplying
    ? beforeWrite(beforeApplying)
    : creationClocks.get(source);
  if (!clock) {
    clock = createNode();
    creationClocks.set(source, clock);
  }
  const result = createEvent<R>();
  createNode({
    parent: [clock],
    family: { owners: [clock] },
    regional: true,
    node: [
      step.mov({ from: 'store', store: nodeOf($id).meta.stateRef, to: 'a' }),
      step.compute({
        fn: ({ bindings }: Batch, _, stack) => {
          const id = stack.a;
          if (id === null) return;
          let byId = bindings.get(source);
          if (!byId) {
            byId = new Map();
            bindings.set(source, byId);
          }
          const listeners = byId.get(id);
          if (listeners) listeners.push(result);
          else byId.set(id, [result]);
        },
      }),
    ],
  });
  return publish(result).map(select);
}

export function orderCommands<
  Commands extends Record<keyof Commands, EventCallable<any>>,
>(commands: Commands): Commands {
  for (const key in commands)
    if (Object.hasOwn(commands, key)) orderCommand(commands[key]);
  return commands;
}

export function orderCommand<T>(event: EventCallable<T>): EventCallable<T> {
  // Run each delivery on its own Effector stack after samplers. A batched
  // sampler here could coalesce deliveries from overlapping scopes. Bound
  // routes already run inside the command that resolved the selected id.
  const resume = createNode({
    child: [event],
    node: [step.run({ fn: value => value })],
  });
  nodeOf(event).seq.unshift(
    step.filter({
      fn: (params, _, stack) => {
        const parent = stack.parent?.node;
        if (parent === resume || (parent && boundRoutes.has(parent)))
          return true;
        launch({ target: resume, params, defer: true });
        return false;
      },
    }),
  );
  return event;
}

// A permanent sample link keeps its last clock payload in the fork. These
// synchronous routes need only the current stack, even for an undefined payload.
export function route<P, T>(
  source: Unit<P> | Node,
  target: Unit<T>,
  map: (value: P, id: string | null) => T,
  options?: {
    selector?: Store<string | null>;
    bound?: boolean;
    filter: (value: P, id: string | null) => boolean;
  },
): void {
  const selector = options?.selector;
  const link = createNode({
    parent: [source],
    child: [target],
    regional: true,
    family: { owners: [source] },
    node: [
      selector &&
        step.mov({
          from: 'store',
          store: nodeOf(selector).meta.stateRef,
          to: 'a',
        }),
      options &&
        step.filter({
          fn: (value, _, stack) => options.filter(value, stack.a),
        }),
      step.compute({ fn: (value, _, stack) => map(value, stack.a) }),
    ],
  });
  if (options?.bound) boundRoutes.add(link);
}

export type Port = {
  event: EventCallable<any>;
  source: EventCallable<any>;
  kind: Kind | undefined;
};
export function port(name: string): Port {
  const event = createEvent<any>(name);
  const source = createEvent<any>();
  const bridge = createNode({
    parent: [source],
    child: [event],
    regional: true,
  });
  const handle: Port = { event, source, kind: undefined };
  // A target or prepend can be wired before the first real instance exists.
  nodeOf(event).seq.unshift(
    step.filter({
      fn: (_, __, stack) =>
        handle.kind !== 'output' || stack.parent?.node === bridge,
    }),
  );
  return handle;
}

export function setKind(handle: Port, kind: Kind | undefined): void {
  handle.kind = kind;
  if (kind === 'output') {
    Object.assign(handle.event, { targetable: false });
    nodeOf(handle.event).meta.derived = true;
  }
}

// Reading the scope with a nested launch here would drain sibling effects in
// reverse order. Take it from the same stack that delivered the command.
export function listen<T>(
  source: Unit<T>,
  run: (value: T, scope: Scope | undefined) => void,
): void {
  createNode({
    parent: [source],
    regional: true,
    family: { owners: [source] },
    node: [step.run({ fn: (value, _, stack) => run(value, stack.scope) })],
  });
}

// A compiler factory prefixes the SID of every store it creates. The root
// snapshot already has its complete SID, selected from the name or factory.
// Align the store and both graph references before any fork reads them.
export function setSnapshotSid($store: Store<unknown>, sid: string): void {
  if ($store.sid === sid) return;
  const { meta } = nodeOf($store);
  Object.assign($store, { sid });
  meta.sid = sid;
  meta.stateRef.sid = sid;
}

// A single command can reach the same store both directly and through a
// relation. Schedule the actual reducer so it reads the last committed state.
export function reduceTo<S, P>(
  $store: Store<S>,
  clock: Unit<P>,
  reduce: (state: S, payload: P) => S,
  target: EventCallable<S>,
  accepts?: Access,
): void {
  const write = createNode({
    child: [target],
    regional: true,
    family: { owners: [$store, clock] },
    node: [
      step.mov({
        from: 'store',
        store: nodeOf($store).meta.stateRef,
        to: 'a',
      }),
      step.compute({
        pure: true,
        fn: (payload, _, stack) => reduce(stack.a, payload),
      }),
    ],
  });

  createNode({
    parent: [clock],
    regional: true,
    family: { owners: [$store, clock] },
    node: [
      step.compute({
        fn: (params, _, stack) => {
          if (!accepts || accepts(stack.scope))
            schedule(stack.scope, { target: write, params, applying: target });
        },
      }),
    ],
  });
}
