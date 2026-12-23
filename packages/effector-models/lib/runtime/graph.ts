import {
  clearNode,
  createEvent,
  createNode,
  is,
  launch,
  scopeBind,
  step,
  withRegion,
  type Event,
  type EventCallable,
  type Node,
  type Store,
  type Scope,
  type StateRef,
  type Unit,
} from 'effector';
import type { Shape } from './types';
import type { Saved } from './snapshot';

// Effector 23. Keep all assumptions about node ownership, steps and fork tables here.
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

// A lazy unit belongs to the region and scope of its declaration. In particular,
// map/combine read their initial values from the current scope during construction.
export function projectionFactory(): <T>(create: () => T) => T {
  const home = createNode({ regional: true });
  return scopeBind(<T>(create: () => T) => withRegion(home, create), {
    safe: true,
  });
}

const probe = createNode({
  node: [
    step.compute({
      fn: (receive, _, stack) => receive(stack.scope),
    }),
  ],
});

// Start the job in the probe step itself. Waiting for launch to return would
// let a second spawn from the same clock claim the key before the first.
export function inScope<T>(
  start: (
    scope: Scope | undefined,
    resolve: (value: T) => void,
    reject: (error: unknown) => void,
  ) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    launch(probe, (scope: Scope | undefined) => {
      try {
        start(scope, resolve, reject);
      } catch (error) {
        reject(error);
      }
    });
  });
}

function owned(region: Node) {
  const members = new Set([region]);
  const containers = new Set([region]);
  for (const root of containers) {
    for (const node of root.family.links) {
      members.add(node);
      if (node.meta.isRegion || node.meta.type === 'factory')
        containers.add(node);
    }
  }
  return { members, containers };
}

export type Kind = 'model' | 'store' | 'command' | 'effect' | 'output';
export type Schema = Map<string, Kind>;

function scopeFilter(scope?: Scope) {
  const owner = scope && new WeakRef(scope);
  return step.filter({
    fn: (_, __, stack) =>
      owner
        ? stack.scope != null && stack.scope === owner.deref()
        : stack.scope == null,
  });
}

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
  const { ids } = localRefs(region);
  for (const id of ids) delete fork.reg[id];
  for (const { key, group, node, codec } of inputs) {
    const values = row[group];
    if (!values || !Object.hasOwn(values, key)) continue;
    const ref: StateRef = node.meta.stateRef;
    const raw = values[key];
    fork.values.idMap[ref.id] = codec?.read ? codec.read(raw) : raw;
    try {
      readRef(scope, ref);
    } finally {
      delete fork.values.idMap[ref.id];
    }
  }
}

function collectInputs(members: Set<Node>, fields: Shape): Input[] {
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
): { schema: Schema; inputs: Input[] } {
  const { members, containers } = owned(region);
  const inputs = persist ? collectInputs(members, fields) : [];
  const gate = scopeFilter(scope);
  const schema: Schema = new Map();
  for (const node of members) {
    if (containers.has(node)) continue;
    // Gate at the first edge, before sample, reducers or effects see foreign data.
    if (
      node.family.owners.some(
        parent => !members.has(parent) && parent.next.includes(node),
      )
    ) {
      node.seq.unshift(gate);
    }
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

const scratch = new Set(['sample', 'combine', 'split', 'guard']);
function localRefs(region: Node) {
  const { members } = owned(region);
  const ids = new Set<string>();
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
  return { members, ids };
}

export function dispose(region: Node, owner?: Scope): void {
  if (!owner) return clearNode(region, { deep: true });
  const scope = owner as Fork;
  const { members, ids } = localRefs(region);
  clearNode(region, { deep: true });
  // Never diff the entire scope. Initializers can also update unrelated stores.
  for (const node of members) scope.warnSerializeNodes.delete(node);
  for (const id of ids) {
    delete scope.reg[id];
    delete scope.values.idMap[id];
  }
}

// A command can trigger several writes through union, normalization and
// cascades. Drain those writes before delivering the next command.
type Delivery = { target: Node; params: unknown };
type Write = Delivery & { applying: Unit<unknown> };
type Queue = {
  scope: Scope | undefined;
  commands: Delivery[];
  writes: Write[];
  cursor: number;
  selected: Map<Store<string | null>, string | null>;
};
let active: Queue | undefined;
const boundRoutes = new WeakSet<Node>();

// Advance independently of the reducer so a thrown error cannot block later
// commands. The barrier lets combine consume each update before the next write.
const advance = createNode({
  node: [step.compute({ priority: 'barrier', batch: true, fn: next })],
});
function commit({ target, params }: Write) {
  launch({
    target: [target, advance],
    params: [params, undefined],
    defer: true,
  });
}

function next() {
  const queue = active!;
  const write = queue.writes.shift();
  if (write) {
    // The first command uses the selection at delivery. Later commands must
    // also see selector changes caused by earlier commands in this tick.
    const reader =
      queue.cursor > 1 && readers.get(write.applying)?.family.links.at(-1);
    if (reader) launch({ target: reader, params: write, defer: true });
    else commit(write);
    return;
  }
  const command = queue.commands[queue.cursor++];
  if (!command) {
    active = undefined;
    return;
  }
  queue.selected.clear();
  launch({ ...command, defer: true });
}

// Effector 23 batches sampler steps (including combine) across scopes. When
// launches overlap, resume the other scope on its original stack once the
// current scope's samplers have drained. No state survives the synchronous tick.
const afterSamplers = createNode({
  node: [step.run({ fn: (job, _, stack) => schedule(stack.scope, job) })],
});
function schedule(scope: Scope | undefined, job: Delivery | Write) {
  if (active && active.scope !== scope) {
    launch({ target: afterSamplers, params: job, defer: true });
    return;
  }
  const queue: Queue = active ?? {
    scope,
    commands: [],
    writes: [],
    cursor: 0,
    selected: new Map(),
  };
  if ('applying' in job) queue.writes.push(job);
  else queue.commands.push(job);
  if (!active) {
    active = queue;
    next();
  }
}

// Each dynamic deletion reader contributes a sampler after its selector.
// The last active reader covers the earlier ones. Effector removes its link
// automatically when the binding's region is disposed.
const readers = new WeakMap<Unit<unknown>, Node>();
export function followSelection<S, R>(
  applying: Unit<S>,
  $id: Store<string | null>,
  read: (id: string | null, state: S) => R | undefined,
): Event<R> {
  let group = readers.get(applying);
  if (!group) {
    group = createNode();
    readers.set(applying, group);
  }
  createNode({
    family: { owners: [group] },
    regional: true,
    node: [
      step.compute({
        priority: 'sampler',
        batch: true,
        fn: commit,
      }),
    ],
  });
  const result = createEvent<R | undefined>();
  route(
    applying,
    result,
    (state, id) => {
      // A direct deletion and its cascade share the same initial selection.
      const selected = active!.selected;
      const previous = selected.get($id);
      if (previous !== undefined) return read(previous, state);
      selected.set($id, id);
      return read(id, state);
    },
    { selector: $id, filter: () => true },
  );
  return result.filterMap(value => value);
}

export function orderCommands<
  Commands extends Record<keyof Commands, EventCallable<any>>,
>(commands: Commands): Commands {
  for (const key in commands)
    if (Object.hasOwn(commands, key)) orderCommand(commands[key]);
  return commands;
}

export function orderCommand<T>(event: EventCallable<T>): EventCallable<T> {
  // Only the event filter and queued deliveries hold this node. It must still
  // advance the queue if the event's region is disposed before delivery.
  const resume = createNode({
    child: [event, advance],
    node: [
      step.compute({ priority: 'sampler', batch: true, fn: value => value }),
    ],
  });
  nodeOf(event).seq.unshift(
    step.filter({
      fn: (params, _, stack) => {
        const parent = stack.parent?.node;
        if (parent === resume || (parent && boundRoutes.has(parent)))
          return true;
        schedule(stack.scope, { target: resume, params });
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
          schedule(stack.scope, { target: write, params, applying: target });
        },
      }),
    ],
  });
}
