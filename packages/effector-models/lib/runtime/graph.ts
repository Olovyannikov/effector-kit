import {
  clearNode,
  createEvent,
  createNode,
  is,
  launch,
  step,
  type EventCallable,
  type Node,
  type Store,
  type StoreWritable,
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

// A selector may derive from the very store being written. Capture the matching
// fact before the write, including when a seeded fork has never read the selector.
export function selectedBefore<T, Row extends { id: string }>(
  $store: Store<T>,
  $id: Store<string | null>,
  removed: (value: T) => Row[] | undefined,
): (row: Row) => boolean {
  const matches = new WeakSet<Row>();
  const ref: StateRef = nodeOf($id).meta.stateRef;
  nodeOf($store).seq.unshift(
    step.compute({
      pure: true,
      fn: (next, _, stack) => {
        const rows = removed(next);
        if (rows?.length) {
          const id = stack.scope ? stack.scope.getState($id) : ref.current;

          const match = rows.find(row => row.id === id);
          if (match) matches.add(match);
        }
        return next;
      },
    }),
  );
  return row => matches.has(row);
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

// Commands dispatched through at() already passed the delivery point.
const boundRoutes = new WeakSet<Node>();
const pending = new WeakMap<object, Node>();
const root = {};

// Start every object write at the same depth, before address resolution or
// normalization. A reactive selection must first let map/combine settle.
// Give each such delivery its own sampler barrier so siblings cannot coalesce.
export function orderCommand<T>(
  event: EventCallable<T>,
  reactive = false,
): EventCallable<T> {
  const node = nodeOf(event);
  const resume = createNode({ child: [event], regional: true });
  node.seq.unshift(
    step.filter({
      fn: (params, _, stack) => {
        const parent = stack.parent?.node;
        if (parent && (parent === resume || boundRoutes.has(parent)))
          return true;
        const owner = stack.scope ?? root;
        let target = resume;
        if (reactive || pending.has(owner)) {
          target = createNode({
            child: [resume],
            node: [
              step.compute({
                priority: 'sampler',
                batch: true,
                fn: value => {
                  if (pending.get(owner) === target) pending.delete(owner);
                  return value;
                },
              }),
            ],
          });
          pending.set(owner, target);
        }
        launch({ target, params, defer: true });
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

// A sample before the writer inserts a second event. Other commands on the
// same clock can then overtake it. Read the dependencies in the same step
// sequence as a store.on reducer and keep the context on this launch only.
export function onWithSources<S, P>(
  $store: StoreWritable<S>,
  clock: Unit<P>,
  sources: readonly Store<unknown>[],
  reduce: (state: S, call: { payload: P; context: readonly unknown[] }) => S,
): void {
  // Effector 23 uses 'read' for store.on but omits it from the public union.
  const priority = 'read' as NonNullable<
    Parameters<typeof step.mov>[0]['priority']
  >;
  createNode({
    parent: [clock],
    child: [$store],
    regional: true,
    family: { owners: [$store, clock, ...sources] },
    node: [
      step.mov({
        from: 'store',
        store: nodeOf($store).meta.stateRef,
        to: 'a',
        priority,
      }),
      step.compute({ pure: true, fn: payload => ({ payload, context: [] }) }),
      ...sources.flatMap($source => [
        step.mov({
          from: 'store',
          store: nodeOf($source).meta.stateRef,
          to: 'b',
        }),
        step.compute({
          pure: true,
          fn: (call, _, stack) => {
            call.context.push(stack.b);
            return call;
          },
        }),
      ]),
      step.compute({
        pure: true,
        fn: (call, _, stack) => reduce(stack.a, call),
      }),
    ],
  });
}
