import {
  clearNode,
  createEffect,
  createEvent,
  createStore,
  createNode,
  is,
  launch,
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
  detachSubscriptions,
  currentRoutes,
  hasBindings,
  SharedProjection,
  recordScope,
  unbindSubscriptions,
  withBindingDefaults,
  withGlobalDefaults,
  withLocalDefaults,
} from './subscriptions';
import { abortError } from './errors';
import { signalPaths, createSignalCopier } from './signals';
import type { AtId } from '../at';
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
  projection?: SharedProjection;
  source?: ProjectionOwner | undefined;
};
let projectionOwner: ProjectionOwner | undefined;

// Abort listeners run synchronously. Close every writer in the cascade
// before the first listener can send a command to a sibling.
const closing = new WeakSet<AbortSignal>();
const closingStores = new WeakSet<Node['meta']>();
// A selector may be used outside its owner's fork. Refinements also depend
// on earlier owners that have no map/combine edge to the resulting store.
type SelectorOwner = Pick<ProjectionOwner, 'scope' | 'source'>;
const selectorOwners = new WeakMap<Node['meta'], SelectorOwner>();
export function isClosing(signal: AbortSignal): boolean {
  return closing.has(signal);
}

function closeProjection(region: Node, members: Set<Node>) {
  // Keep the refs readable for deleted events, but stop routing commands
  // through them before abort callbacks can create or use another binding.
  for (const { meta } of members)
    if (meta.op === 'store') closingStores.add(meta);
  detachSubscriptions(region);
}

const relationCleanup = new WeakMap<AbortSignal, (() => void)[]>();
export function closeWrites(signal: AbortSignal, region: Node): void {
  if (closing.has(signal)) return;
  closing.add(signal);
  closeProjection(region, owned(region).members);
  // User listeners may run first or stop propagation. Detach every local
  // self-relation before dispatching the first abort in the cascade.
  const cleanup = relationCleanup.get(signal);
  if (!cleanup) return;
  relationCleanup.delete(signal);
  for (const detach of cleanup) detach();
}

function isLive(owner: ProjectionOwner) {
  // A saved command can keep the signal reachable after the fork is gone.
  if (scopeReleased(owner.scope)) return false;
  const signal = owner.signal.deref();
  return !!signal && !signal.aborted && !closing.has(signal);
}

// A refinement can belong to a different instance than its source. Its
// own region stays open, but writes require every owner in the chain.
function hasLiveOwners(owner: ProjectionOwner | undefined) {
  while (owner) {
    if (!isLive(owner)) return false;
    owner = owner.source;
  }
  return true;
}

// Self-relations must settle in the original write. Store instance hooks
// weakly by fork so an abandoned scope can take its hooks with it.
export function relationHooks<T>(): {
  add(hook: T): void;
  active(): readonly T[];
} {
  const shared: T[] = [];
  let local: WeakMap<object, Set<T>> | undefined;
  return {
    add(hook: T) {
      if (!projectionOwner) {
        shared.push(hook);
        return;
      }
      const signal = projectionOwner.signal.deref();
      if (!signal || !isLive(projectionOwner)) return;
      local ??= new WeakMap();
      const key = currentRoutes();
      const hooks = local.get(key) ?? new Set<T>();
      local.set(key, hooks);
      hooks.add(hook);
      const cleanup = relationCleanup.get(signal) ?? [];
      cleanup.push(() => hooks.delete(hook));
      relationCleanup.set(signal, cleanup);
    },
    active() {
      const hooks = local?.get(currentRoutes());
      return hooks?.size ? [...shared, ...hooks] : shared;
    },
  };
}

// Capture the writer's owner once. Extensions and selection commands can be
// declared later, even from the description of another instance.
type Access = (scope: Scope | undefined) => boolean;
function ownsScope(
  owner: WeakRef<Scope> | undefined,
  scope: Scope | undefined,
) {
  return owner ? !!scope && owner.deref() === scope : !scope;
}

function ownerAccess(): Access | undefined {
  const owner = projectionOwner;
  if (!owner) return;
  return scope => isLive(owner) && ownsScope(owner.scope, scope);
}

// Shared inputs can outlive the binding itself. Check both lifetimes without
// restricting a live binding of a shared root to its creator's fork.
function bindingGuard(inputs: readonly Store<unknown>[]) {
  const owner = projectionOwner;
  const available = inputs.map(selectorGuard);
  return () => hasLiveOwners(owner) && available.every(check => check());
}

// Keep attempts observable on the public event. Check the command owner
// before mapping payloads, reading selectors or writing to a shared model.
export function commandClock<T>(
  event: Event<T>,
  inputs: readonly Store<unknown>[] = [],
): Event<T> {
  if (!projectionOwner && !inputs.length) return event;
  return event.filter({ fn: bindingGuard(inputs) });
}

export interface SelectionCall<Payload> {
  payload: Payload;
  context: readonly unknown[];
}

// Selection commands already run in delivery order. Read the criteria on
// the same stack so a sample clock cache cannot retain the last patch.
export function routeSelection<T>(
  clock: Event<T>,
  $context: Store<readonly unknown[]>,
  target: EventCallable<SelectionCall<T>>,
): void {
  createNode({
    parent: [clock],
    child: [target],
    regional: true,
    family: { owners: [clock, $context] },
    node: [
      step.mov({
        from: 'store',
        store: nodeOf($context).meta.stateRef,
        to: 'a',
      }),
      step.compute({
        fn: (payload, _, stack) => ({ payload, context: stack.a }),
      }),
    ],
  });
}

// A saved spawn resolves its path without launching the bound command.
export function bindingAccess($id: Store<string | null>): Access {
  const owner = projectionOwner;
  const available = bindingGuard([$id]);
  return scope => {
    if (!available()) return false;
    owner?.projection?.subscribe(scope);
    return true;
  };
}

export function guardObjectWrites(restore: Event<unknown>): Access | undefined {
  const accepts = ownerAccess();
  // restore writes the snapshot directly, bypassing the reducer queue.
  nodeOf(restore).seq.unshift(
    step.filter({
      fn: (_, __, stack) => {
        if (accepts && !accepts(stack.scope)) return false;
        if (stack.scope) recordScope(stack.scope);
        return true;
      },
    }),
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

type Project = <T>(create: () => T, region?: 'owner' | 'caller' | 'child') => T;

function scopeReleased(scope: WeakRef<Scope> | undefined): boolean {
  return scope !== undefined && !scope.deref();
}

export function projectionFactory(kind?: 'relation'): Project {
  // The parent can be prepared before the first withRegion(home, ...) call.
  const home = createNode({ regional: true, meta: { isRegion: true } });
  // A relation index can be built after prepare. Give its pure stores their
  // own read hooks without sharing the local delete and rename reactions.
  const owner =
    kind === 'relation' && projectionOwner
      ? {
          ...projectionOwner,
          projection: new SharedProjection(projectionOwner.projection),
        }
      : projectionOwner;
  return (create, region = 'owner') => {
    if (home.scope === null) throw Error('Model region has been released');
    if (scopeReleased(owner?.scope))
      throw Error('Model scope has been released');
    if (region !== 'caller' || (owner && !projectionOwner)) {
      if (region === 'owner' || !owner?.projection)
        return project(home, owner, create);
      return project(
        home,
        { ...owner, projection: new SharedProjection(owner.projection) },
        create,
      );
    }
    if (!projectionOwner) return withGlobalDefaults(create);
    // Both private and shared bindings depend on the caller and the source.
    // Only shared bindings can subscribe in other forks.
    const source =
      owner?.signal === projectionOwner.signal ? owner.source : owner;
    const caller: ProjectionOwner = {
      scope: projectionOwner.scope,
      signal: projectionOwner.signal,
      source,
    };
    if (!owner || owner.projection)
      caller.projection = new SharedProjection(owner?.projection);
    else if (!source) return withLocalDefaults(create);
    const binding = createNode({ regional: true, meta: { isRegion: true } });
    return project(binding, caller, create);
  };
}

function project<T>(
  home: Node,
  owner: ProjectionOwner | undefined,
  create: () => T,
): T {
  const start = home.family.links.length;
  try {
    const initialize = !owner
      ? withGlobalDefaults
      : owner.projection
        ? withBindingDefaults
        : withLocalDefaults;
    return initialize(() => withModelRegion(home, owner, create));
  } finally {
    const projection = owner?.projection;
    const bound = hasBindings(home);
    if (projection || owner?.source || bound) {
      const graph = owned(home, start);
      const added = projection?.reserve(graph.members) ?? graph.members;
      if (owner?.scope || owner?.source) {
        for (const { meta } of added)
          if (meta.op === 'store') selectorOwners.set(meta, owner);
      }
      if (projection)
        trackProjection(projection, added, owner.scope ? 'scoped' : 'global');
      if (bound) {
        const ids = stateRefIds.get(home);
        if (ids) trackStateRefs(graph, ids);
        bindSubscriptions(home, graph);
        // An abort listener can be the first reader of a lazy selection.
        // Its new stores missed the initial closeWrites traversal.
        if (owner && !isLive(owner)) closeProjection(home, graph.members);
      }
    }
  }
}

// A binding created during an instance description belongs to that caller.
// Only late access to a child needs to re-enter the parent's region.
export function instanceBinding<R>(
  create: ($id: Store<string | null>, $publicId: Store<string | null>) => R,
  inModel: Project,
): (id: AtId) => R {
  return id =>
    inModel(() => {
      // A binding needs its own read hook. Commands must read the source
      // directly, before map runs on an unbatched selection change.
      if (typeof id !== 'string' && !projectionOwner?.projection)
        return create(id, id);
      const $source =
        typeof id === 'string'
          ? createStore<string | null>(id, { serialize: 'ignore' })
          : bindingSource(id);
      return create(
        $source,
        $source.map(value => value),
      );
    }, 'caller');
}

function trackProjection(
  projection: SharedProjection,
  nodes: Set<Node>,
  mode: 'scoped' | 'global' | 'local',
) {
  localRefs(nodes, projection.ids);
  projection.track(nodes, mode);
}

// A selector may be read before another instance uses it. Effector runs
// before steps just once per fork, so install the read hooks during prepare.
// Only follow pure store dependencies. Commands and reactions stay local.
const bindingInputs = new WeakSet<Node>();
const pendingInputs = new WeakMap<Node, () => void>();

export function bindingSource<T>($store: Store<T>): Store<T> {
  if (projectionOwner?.projection) useInput(nodeOf($store));
  return $store;
}

// A binding can outlive the instance that supplied its selector. After
// clearNode, reading a saved ref can silently initialize the default id.
// Capture map/combine inputs while they are still connected.
const selectorGuards = new WeakMap<Node, () => boolean>();
function selectorGuard($store: Store<unknown>): () => boolean {
  const node = nodeOf($store);
  const cached = selectorGuards.get(node);
  if (cached) return cached;
  const source: StateRef | null = node.meta.stateRef;
  if (!source) return () => false;
  const refs = new Set([source]);
  const inputs: Node['meta'][] = [];
  for (const ref of refs) {
    const { meta } = ref as StateRef & { meta?: Node['meta'] };
    if (meta) inputs.push(meta);
    for (const op of ref.before ?? []) {
      if (op.from) refs.add(op.from);
    }
  }
  const available = () =>
    inputs.every(meta => {
      if (meta.stateRef === null || closingStores.has(meta)) return false;
      const owner = selectorOwners.get(meta);
      return !scopeReleased(owner?.scope) && hasLiveOwners(owner?.source);
    });
  selectorGuards.set(node, available);
  return available;
}

function useInput(store: Node) {
  bindingInputs.add(store);
  pendingInputs.get(store)?.();
}

function isSelectorLink(node: Node) {
  return node.meta.op === 'map' || node.meta.op === 'combine';
}

function sharedSelectors(members: Set<Node>) {
  const selectors = new Set<Node>();
  function addTargets(link: Node) {
    for (const target of link.next) {
      if (target.meta.op === 'store' && members.has(target))
        selectors.add(target);
    }
  }
  for (const node of members) {
    if (SharedProjection.has(node)) {
      selectors.add(node);
      continue;
    }
    if (!isSelectorLink(node)) continue;
    // The target also appears in family.owners. Inspect only this region's
    // links, not the entire listener list of a shared store.
    if (
      node.family.owners.some(
        input =>
          input.meta.op === 'store' &&
          !node.next.includes(input) &&
          !members.has(input),
      )
    )
      addTargets(node);
  }
  for (const store of selectors) {
    if (store.meta.op !== 'store') continue;
    for (const link of store.next) {
      if (members.has(link) && isSelectorLink(link)) addTargets(link);
    }
  }
  return selectors;
}

function trackBindingInputs(members: Set<Node>, scoped: boolean) {
  const selectors = sharedSelectors(members);
  if (!selectors.size) return;
  for (const store of members) {
    if (store.meta.op !== 'store' || SharedProjection.has(store)) continue;
    const chain = new Set([store]);
    const inputs: Node[] = [];
    for (const link of store.family.owners) {
      if (
        !members.has(link) ||
        !link.next.includes(store) ||
        !isSelectorLink(link)
      )
        continue;
      chain.add(link);
      for (const parent of link.family.owners) {
        if (
          parent.meta.op === 'store' &&
          members.has(parent) &&
          parent !== store
        )
          inputs.push(parent);
      }
    }
    const projection = new SharedProjection();
    const added = projection.reserve(chain);
    pendingInputs.set(store, () => {
      pendingInputs.delete(store);
      trackProjection(projection, added, scoped ? 'scoped' : 'local');
      for (const parent of inputs) useInput(parent);
    });
    if (selectors.has(store) || bindingInputs.has(store)) useInput(store);
  }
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
  sampled: boolean;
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
  signals: AbortSignal[],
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
  const copy = row.signals && createSignalCopier(signals);
  for (const { key, group, node, codec, sampled } of inputs) {
    const values = row[group];
    const fields = row.signals?.[group];
    const paths =
      fields && Object.hasOwn(fields, key) ? fields[key] : undefined;
    if (
      !values ||
      (!Object.hasOwn(values, key) && !(sampled && typeof paths === 'number'))
    )
      continue;
    const ref: StateRef = node.meta.stateRef;
    const raw = values[key];
    let decoded = codec?.read ? codec.read(raw) : raw;
    if (sampled && copy) {
      if (paths !== undefined) decoded = copy(raw, paths);
    } else if (sampled) {
      // Older snapshots infer paths independently from each initial value.
      const [initial] = signalPaths([ref.current], signals);
      if (initial !== undefined)
        decoded = createSignalCopier(signals, { legacy: true })(raw, initial);
    }
    fork.values.idMap[ref.id] = decoded;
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
  signals: AbortSignal[],
): Input[] {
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
      if (signals.includes(ref.current) && !codec) continue;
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
      sampled:
        !codec &&
        node.family.owners.some(parent => parent.meta.op === 'sample'),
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
  signals: AbortSignal[],
): { schema: Schema; inputs: Input[] } {
  const graph = owned(region);
  const { members, containers } = graph;
  const inputs = signals.length ? collectInputs(members, fields, signals) : [];
  if (scope) trackStateRefs(graph);
  trackBindingInputs(members, !!scope);
  bindSubscriptions(region, graph, scope);
  const owner: SelectorOwner = { scope: scope && new WeakRef(scope) };
  const schema: Schema = new Map();
  for (const node of members) {
    if (containers.has(node)) continue;
    // Model effects resolve shared bindings in the caller's scope. A raw
    // effect created by the description belongs only to this instance.
    if (node.meta.op === 'effect' && !localEffects.has(node))
      node.seq.unshift(effectGuard(scope => ownsScope(owner.scope, scope)));
    // Per-lifetime state is transient. A user SID must not overwrite a neighbour.
    if (node.meta.op === 'store') {
      // Nested projections may already have registered a longer owner chain.
      if (owner.scope && !selectorOwners.has(node.meta))
        selectorOwners.set(node.meta, owner);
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

const localEffects = new WeakMap<Node, () => void>();

export function createModelEffect<P, D, F = Error>(
  handler: (params: P) => Promise<D>,
  localCommand = false,
): Effect<P, D, F> {
  const owner = projectionOwner;
  if (!owner && !localCommand) return createEffect<P, D, F>(handler);
  const inOwnerScope = ownerAccess();

  // The effect's region governs disposal. The handler resolves the actual
  // model in the calling fork, including projections of a shared root.
  // Capture just the effect's refs (inFlight, pending and the inner counter)
  // before application code can attach more stores.
  const region = createNode({ regional: true, meta: { isRegion: true } });
  const runFx = withRegion(region, () => createEffect<P, D, F>(handler));
  const ids = localRefs(owned(region).members);
  const pending = new Set<WeakRef<Fork>>();
  const refs = new WeakMap<Fork, WeakRef<Fork>>();
  function release(scope: Fork) {
    for (const id of ids) delete scope.reg[id];
    const ref = refs.get(scope);
    if (ref) pending.delete(ref);
  }
  if (owner) {
    // A spawn can wrap a longer-lived binding. Check the effect's own
    // lifetime here while allowing calls from other forks.
    const node = nodeOf(runFx);
    node.seq.unshift(effectGuard(() => hasLiveOwners(owner)));
    // Deletion can disconnect pending before a shared job settles.
    localEffects.set(node, () => {
      for (const ref of pending) {
        const scope = ref.deref();
        if (scope) release(scope);
      }
    });
  }
  createNode({
    parent: [runFx.pending],
    family: { owners: [runFx.pending] },
    regional: true,
    node: [
      step.compute({
        fn: (busy, _, stack) => {
          const scope = stack.scope as Fork | undefined;
          if (!scope || inOwnerScope?.(scope)) return;
          if (!busy) return release(scope);
          const ref = refs.get(scope) ?? new WeakRef(scope);
          refs.set(scope, ref);
          pending.add(ref);
        },
      }),
    ],
  });
  return runFx;
}

// clearNode removes the runner, but Effector still counts calls to the effect.
// Reject direct calls (including allSettled) and stop before the fork counter.
// A graph edge carries a plain payload and has no promise to settle.
function rejectCall(
  call: { req?: { rj?: (error: Error) => void } },
  stack: Stack,
) {
  if (!stack.parent) call?.req?.rj?.(abortError());
  return false;
}
const rejectReleased = step.filter({
  fn: (call, _, stack) => rejectCall(call, stack),
});

function effectGuard(accepts: Access) {
  return step.filter({
    fn: (call, _, stack) => {
      return accepts(stack.scope) || rejectCall(call, stack);
    },
  });
}

export function dispose(region: Node, owner?: Scope): void {
  unbindSubscriptions(region);
  // Include lazy projections and partially constructed instances as well.
  const { members } = owned(region);
  const ids = owner && localRefs(members, stateRefIds.get(region));
  clearNode(region, { deep: true });
  for (const node of members) {
    if (node.meta.op !== 'effect') continue;
    localEffects.get(node)?.();
    localEffects.delete(node);
    node.seq.push(rejectReleased);
  }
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

// A description may fail before prepare isolates its external links.
// Check the relation owner as well as the destination model's writer.
function relationGuard() {
  const accepts = ownerAccess();
  return accepts && step.filter({ fn: (_, __, stack) => accepts(stack.scope) });
}

export function relationClock<T>(source: Event<T>): Event<T> {
  const clock = source.map(value => value);
  const guard = relationGuard();
  if (guard) nodeOf(clock).seq.unshift(guard);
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
    node: [relationGuard()],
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
    if (scope) recordScope(scope);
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
      step.filter({ fn: selectorGuard($id) }),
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

type CapturedId = Store<{ id: string | null } | null>;

function selectionSteps($id: Store<string | null>, $captured?: CapturedId) {
  const available = bindingGuard([$id]);
  if (!$captured)
    return [
      step.filter({ fn: available }),
      step.mov({ from: 'store', store: nodeOf($id).meta.stateRef, to: 'a' }),
    ];

  // Outputs from a deletion use the selection captured before teardown.
  // Don't read the live store at all if the batch already has an address.
  return [
    step.mov({
      from: 'store',
      store: nodeOf($captured).meta.stateRef,
      to: 'a',
    }),
    step.filter({
      fn: (_, __, stack) => {
        if (stack.a) {
          stack.a = stack.a.id;
          return true;
        }
        if (!available()) return false;
        // Effector reads the current stack's scope.
        // eslint-disable-next-line effector/no-getState
        stack.a = $id.getState();
        return true;
      },
    }),
  ];
}

// A permanent sample link keeps its last clock payload in the fork. These
// synchronous routes need only the current stack, even for an undefined payload.
export function route<P, T>(
  source: Unit<P> | Node,
  target: Unit<T>,
  map: (value: P, id: string | null) => T,
  options?: {
    selector?: Store<string | null>;
    captured?: CapturedId;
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
      ...(selector ? selectionSteps(selector, options?.captured) : []),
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

export function commandResolver(
  port: Port,
  field: (name: string) => EventCallable<unknown>,
): (name: string) => EventCallable<unknown> {
  // Capture the binding's fork here, before a different reader resolves it.
  const scope = projectionOwner?.scope;
  return name => {
    if (nodeOf(port.event).scope !== null && !scopeReleased(scope))
      return field(name);
    // The first observer can be another instance. Its disposal must only
    // disconnect its own subscription, not clear the shared attempt event.
    return withRegion(createNode(), () => createEvent(name));
  };
}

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
