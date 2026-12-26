import {
  clearNode,
  createEvent,
  createNode,
  createStore,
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
  type Stack,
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

// Lazy projections created inside an instance inherit its fork. External
// clocks can keep graph nodes alive, so keep only a weak link to that fork.
let projectionOwner: WeakRef<Scope> | undefined;

export function withModelRegion<T>(
  region: Node,
  owner: WeakRef<Scope> | undefined,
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

export function projectionFactory(): <T>(create: () => T) => T {
  const home = createNode({ regional: true });
  const owner = projectionOwner;
  const run = <T>(create: () => T) => withModelRegion(home, owner, create);
  if (!owner) return scopeBind(run, { safe: true });
  return create => {
    const scope = owner.deref();
    if (!scope) throw Error('Model scope has been released');
    return scopeBind(run, { scope })(create);
  };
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

function identitySignal(signal: AbortSignal) {
  return signal;
}

// Abort listeners can retain the fork. Keep the live signal in the fork
// instead of the graph's default state. The override survives seed() and
// dispose() removes it along with the instance's other local state.
export function signalStore(
  scope: Scope | undefined,
  signal: AbortSignal,
): Store<AbortSignal> {
  const $source = createStore(scope ? AbortSignal.abort(null) : signal, {
    serialize: 'ignore',
  });
  const $signal = $source.map(identitySignal);
  if (scope) {
    const fork = scope as Fork;
    const id = nodeOf($source).meta.stateRef.id;
    fork.values.idMap[id] = signal;
    delete fork.reg[id];
    delete fork.reg[nodeOf($signal).meta.stateRef.id];
  }
  return $signal;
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
  const ids =
    subscriptions.get(region)?.ids ?? localRefs(owned(region).members);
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

// Effector 23 enqueues clock.next in declaration order. Moving a listener to
// additionalLinks would put it after every unbatched sample on that clock.
// Keep a position in next and let each fork own the actual subscription.
type Routes = WeakMap<Node, Node>;
const $routes = createStore(null, { serialize: 'ignore' }).map(
  (): Routes => new WeakMap(),
);
const positions = new WeakMap<Node, { next: Node[]; users: number }>();
type Subscriptions = {
  routes: Routes;
  links: WeakRef<Node>[];
  ids: Set<string> | undefined;
};
const subscriptions = new WeakMap<Node, Subscriptions>();
const samplingOps = new Set(['sample', 'perform', 'split', 'guard']);

function routesFor(scope?: Scope) {
  // Effector selects the current fork before reading a node's steps.
  // eslint-disable-next-line effector/no-getState
  return scope ? scope.getState($routes) : $routes.getState();
}

function createPosition(next: Node[]): Node {
  const empty = createNode();
  const position: Node = {
    ...empty,
    get seq() {
      return routesFor().get(position)?.seq ?? empty.seq;
    },
    get scope() {
      return routesFor().get(position)?.scope ?? empty.scope;
    },
    get next() {
      return routesFor().get(position)?.next ?? empty.next;
    },
    get meta() {
      return routesFor().get(position)?.meta ?? empty.meta;
    },
  };
  positions.set(position, { next, users: 0 });
  return position;
}

function remove(nodes: Node[], node: Node) {
  const index = nodes.indexOf(node);
  if (index >= 0) nodes.splice(index, 1);
}

// Reuse only consecutive positions after the last listener of this fork.
// Crossing a regular listener would change the order of batch: false.
function subscribe(next: Node[], index: number, routes: Routes): Node {
  let start = index;
  while (start > 0) {
    const previous = next[start - 1]!;
    if (!positions.has(previous) || routes.has(previous)) break;
    start--;
  }
  const position = start < index ? next[start]! : createPosition(next);
  if (start < index) next.splice(index, 1);
  else next[index] = position;
  positions.get(position)!.users++;
  return position;
}

// Mirror Effector's crosslink lifetime without retaining the instance through
// a shared unit. A direct clearNode clears the marker. Region cleanup only
// detaches it, so the remaining clocks or targets can still participate.
function cleanupMarker(
  parent: Node,
  owner: WeakRef<Subscriptions>,
  localTrigger?: string,
): Node {
  const marker = createNode({
    meta: {
      get onTrigger() {
        // A local store belongs to one instance, even after an await. Only
        // shared stores need to resolve .off() in the caller's current fork.
        return localTrigger ?? routesFor().get(marker)?.meta.onTrigger;
      },
    },
    family: { owners: [parent] },
  });
  // Effector 23 sets scope to null when clearing a node, including on .off().
  let state = marker.scope;
  Object.defineProperty(marker, 'scope', {
    get: () => state,
    set(value) {
      state = value;
      const bindings = owner.deref();
      if (value === null && bindings) detach(bindings, marker);
    },
  });
  return marker;
}

function detach({ routes, links }: Subscriptions, marker: Node) {
  const node = routes.get(marker);
  if (!node) return;
  for (let i = links.length - 1; i >= 0; i--) {
    const link = links[i]!.deref();
    if (!link || routes.get(link) !== node) continue;
    links.splice(i, 1);
    routes.delete(link);
    if (link !== marker) release(link);
  }
  clearNode(node);
}

function guardLink(node: Node, required: Set<Node>, multipleTargets: boolean) {
  const check = step.filter({
    fn: () => {
      for (const owner of required) if (owner.scope === null) return false;
      if (!multipleTargets) return true;
      // Region cleanup removes only the affected destinations. Never send
      // to a cleared effect, which would leave the fork's counter pending.
      for (let i = node.next.length - 1; i >= 0; i--) {
        if (node.next[i]!.scope === null) node.next.splice(i, 1);
      }
      return node.next.length > 0;
    },
  });
  // A sibling can clear a clock, source or target while the sampler is queued.
  const barrier = node.seq.findIndex(cmd => cmd.order?.priority === 'sampler');
  if (barrier >= 0) node.seq.splice(barrier + 1, 0, check);
  node.seq.unshift(check);
}

function bindSubscriptions(region: Node, members: Set<Node>, scope?: Scope) {
  const routes = routesFor(scope);
  const links: WeakRef<Node>[] = [];
  // clearNode can erase the steps and state refs before the instance is deleted.
  const bindings = { routes, links, ids: scope && localRefs(members) };
  subscriptions.set(region, bindings);
  const owner = new WeakRef(bindings);
  function register(link: Node, node: Node) {
    routes.set(link, node);
    links.push(new WeakRef(link));
  }

  for (const node of members) {
    if (node === region) continue;
    const hasExternalOwner = node.family.owners.some(
      parent => !members.has(parent),
    );
    if (hasExternalOwner) {
      const sampling = samplingOps.has(node.meta.op);
      const joinsClocks =
        !node.seq.length && (sampling || node.meta.op === 'merge');
      const multipleTargets = node.meta.op === 'sample' && node.next.length > 1;
      const sourceCache =
        node.meta.op === 'sample' &&
        !node.next.length &&
        node.family.links.length > 1;
      const required = new Set<Node>();
      for (const parent of node.family.owners) {
        const index = parent.next.indexOf(node);
        if (joinsClocks && index >= 0)
          register(cleanupMarker(parent, owner), node);
        if (members.has(parent)) continue;
        if (index >= 0) register(subscribe(parent.next, index, routes), node);
        remove(parent.family.links, node);
        if (!sampling || joinsClocks) continue;
        // The source cache also lists the targets as owners. The joint
        // sample handles their removal and still needs fresh source values.
        if (sourceCache && node.family.links.includes(parent)) continue;
        if (multipleTargets && node.next.includes(parent)) continue;
        required.add(parent);
      }
      if (multipleTargets) {
        for (const target of node.next)
          register(cleanupMarker(target, owner), node);
      }
      if (required.size || multipleTargets)
        guardLink(node, required, multipleTargets);
    }
    for (const target of node.family.links) {
      if (!members.has(target)) remove(target.family.owners, node);
      // A local store also needs the marker when its trigger is shared.
      if (
        hasExternalOwner &&
        node.meta.onTrigger &&
        target.meta.op === 'store'
      ) {
        remove(target.family.links, node);
        const trigger = members.has(target) ? node.meta.onTrigger : undefined;
        register(cleanupMarker(target, owner, trigger), node);
      }
    }
  }
  if (scope && links.length) abandoned.register(scope, links, region);
}

function release(link: Node) {
  const position = positions.get(link);
  if (!position) return clearNode(link);
  if (--position.users) return;
  remove(position.next, link);
  positions.delete(link);
}

function releaseAll(links: WeakRef<Node>[], routes?: Routes) {
  while (links.length) {
    const link = links.pop()!.deref();
    if (!link) continue;
    routes?.delete(link);
    release(link);
  }
}

const abandoned = new FinalizationRegistry<WeakRef<Node>[]>(releaseAll);

function unbindSubscriptions(region: Node) {
  const bindings = subscriptions.get(region);
  if (!bindings) return;
  abandoned.unregister(region);
  subscriptions.delete(region);
  releaseAll(bindings.links, bindings.routes);
  return bindings.ids;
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
  bindSubscriptions(region, members, scope);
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

const scratch = new Set([...samplingOps, 'combine']);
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

export function dispose(region: Node, owner?: Scope): void {
  const initialIds = unbindSubscriptions(region);
  if (!owner) return clearNode(region, { deep: true });

  const scope = owner as Fork;
  // Include lazy projections and partially constructed instances as well.
  const { members } = owned(region);
  const ids = localRefs(members, initialIds);
  clearNode(region, { deep: true });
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
