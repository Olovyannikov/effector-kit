import { reservedField, type Schema } from '../runtime/schema';
import {
  clearNode,
  combine,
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
  type StoreWritable,
  type StateRef,
  type Unit,
} from 'effector';
import {
  bindSubscriptions,
  detachSubscriptions,
  recordScope,
  currentRoutes,
  hasBindings,
  LocalProjection,
  ownsCurrentRoutes,
  publicProjection,
  unbindSubscriptions,
  withBindingDefaults,
  withGlobalDefaults,
} from './subscriptions';
import { abortError } from '../runtime/errors';
import { validSaved } from '../runtime/validate';
import type { AtId } from '../at';
import type { Shape } from '../runtime/types';
import type { Saved } from '../runtime/snapshot';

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
  region: WeakRef<Node>;
  projection?: LocalProjection;
  source?: ProjectionOwner | undefined;
};
let projectionOwner: ProjectionOwner | undefined;

// Abort listeners run synchronously. Close every writer in the cascade
// before the first listener can send a command to a sibling.
const closing = new WeakSet<AbortSignal>();
const closingStores = new WeakSet<Node['meta']>();
// A selector may be used outside its owner's fork. Refinements also depend
// on earlier owners that have no map/combine edge to the resulting store.

// A cached scope read bypasses the before steps. Invalidate those refs when
// a secondary owner dies, after its deletion handlers have seen the last row.
const dependents = new WeakMap<Node, Set<WeakRef<LocalProjection>>>();
function trackSources(projection: LocalProjection, upstream: ProjectionOwner) {
  for (
    let source: ProjectionOwner | undefined = upstream;
    source;
    source = source.source
  ) {
    const region = source.region.deref();
    if (!region) continue;
    const users = dependents.get(region) ?? new Set();
    dependents.set(region, users);
    projection.dependOn(users);
  }
}
const selectorOwners = new WeakMap<Node['meta'], ProjectionOwner>();
// An instance may export its own public stores and command attempts even
// though their Effector nodes live outside the disposable region.
const publicOwners = new WeakMap<Node, WeakRef<AbortSignal>>();
function publicUnit<T>(owner: ProjectionOwner | undefined, create: () => T): T {
  const value = withModelRegion(createNode(), undefined, create);
  if (owner && (is.store(value) || is.event(value))) {
    const node = nodeOf(value);
    publicOwners.set(node, owner.signal);
    // Keep the unit readable after disposal, but evict each cached value.
    if (is.store(value)) {
      publicOwners.set(nodeOf(value.updates), owner.signal);
      // The public ref loses its input chain on disposal. A later binding
      // still needs the original owners to reject a released selector.
      selectorOwners.set(node.meta, owner);
      const id = node.meta.stateRef.id;
      owner.projection?.expose(node.meta.stateRef);
      // A downstream map can read this detached store before seed runs.
      // Include it in the declaring region's pre-restore cache eviction.
      const region = owner.region.deref();
      if (region && owner.scope) {
        const ids = stateRefIds.get(region) ?? new Set<string>();
        ids.add(id);
        stateRefIds.set(region, ids);
      }
    }
  }
  return value;
}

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

const relationCleanup = new WeakMap<AbortSignal, Set<() => void>>();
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
    if (!isLive(owner) || !ownsCurrentRoutes(owner.scope)) return false;
    owner = owner.source;
  }
  return true;
}

// Self-relations must settle in the original write. Store instance hooks
// weakly by fork so an abandoned scope can take its hooks with it.
export function relationHooks<T>(validateShared = false): {
  add(hook: T): void;
  active(): readonly T[];
} {
  const shared: T[] = [];
  // A shared declaration applies to every fork, even those which registered
  // a local rule first. Never pin a fork through its local rules.
  const locals = validateShared ? new Set<WeakRef<Set<T>>>() : undefined;
  const collected = locals
    ? new FinalizationRegistry<WeakRef<Set<T>>>(ref => locals.delete(ref))
    : undefined;
  const refs = new WeakMap<Set<T>, WeakRef<Set<T>>>();
  let local: WeakMap<object, Set<T>> | undefined;
  return {
    add(hook: T) {
      if (!projectionOwner) {
        shared.push(hook);
        return;
      }
      if (!liveIn(projectionOwner, projectionOwner.scope?.deref())) return;
      local ??= new WeakMap();
      const key = currentRoutes(projectionOwner.scope?.deref());
      const hooks = local.get(key) ?? new Set<T>();
      local.set(key, hooks);
      if (locals && !hooks.size) {
        const ref = new WeakRef(hooks);
        refs.set(hooks, ref);
        locals.add(ref);
        collected?.register(hooks, ref, hooks);
      }
      hooks.add(hook);
      // A self-relation runs in the writer, without a separate event
      // carrying a scope guard. Remove it when any of its owners closes.
      const signals: WeakRef<AbortSignal>[] = [];
      function detach() {
        for (const ref of signals) {
          const signal = ref.deref();
          if (signal) relationCleanup.get(signal)?.delete(detach);
        }
        hooks.delete(hook);
        if (locals && !hooks.size) {
          locals.delete(refs.get(hooks)!);
          collected?.unregister(hooks);
        }
      }
      for (
        let owner: ProjectionOwner | undefined = projectionOwner;
        owner;
        owner = owner.source
      ) {
        signals.push(owner.signal);
        const signal = owner.signal.deref()!;
        const cleanup = relationCleanup.get(signal) ?? new Set();
        cleanup.add(detach);
        relationCleanup.set(signal, cleanup);
      }
    },
    active() {
      if (locals && !projectionOwner) {
        const all = [...shared];
        for (const ref of locals) {
          const rules = ref.deref();
          if (rules) all.push(...rules);
          else locals.delete(ref);
        }
        return all;
      }
      const hooks = local?.get(currentRoutes(projectionOwner?.scope?.deref()));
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

function liveIn(owner: ProjectionOwner | undefined, scope: Scope | undefined) {
  while (owner) {
    if (!isLive(owner) || !ownsScope(owner.scope, scope)) return false;
    owner = owner.source;
  }
  return true;
}
export function ownerAccess(): Access | undefined {
  const owner = projectionOwner;
  if (!owner) return;
  return scope => liveIn(owner, scope);
}

// A shared input can outlive the binding that selected it.
function bindingGuard(inputs: readonly Store<unknown>[]) {
  const owner = projectionOwner;
  const available = inputs.map(selectorGuard);
  return () => hasLiveOwners(owner) && available.every(check => check());
}

// Shared storage cannot tell which extension supplied an interface.
// Keep the lifetime information, not just a command predicate. A derived
// interface must also be able to place its projections in the owning graph.
const interfaceOwners = new WeakMap<object, ProjectionOwner>();
export function canAccessInterface(
  source: object,
  scope: Scope | undefined,
): boolean {
  return liveIn(interfaceOwners.get(source), scope);
}
function joinOwners(owners: Iterable<ProjectionOwner | undefined>) {
  const unique = new Map<WeakRef<AbortSignal>, ProjectionOwner>();
  for (let owner of owners) {
    while (owner) {
      unique.set(owner.signal, owner);
      owner = owner.source;
    }
  }
  let source: ProjectionOwner | undefined;
  for (const owner of [...unique.values()].reverse()) {
    source = owner.source === source ? owner : { ...owner, source };
  }
  return source;
}
export function interfaceOwner(
  upstream: readonly object[],
): ProjectionOwner | undefined {
  return joinOwners([
    projectionOwner,
    ...upstream.map(item => interfaceOwners.get(item)),
  ]);
}
export function ownInterface<T extends object>(
  value: T,
  owner: ProjectionOwner | undefined,
): T {
  if (owner) interfaceOwners.set(value, owner);
  return value;
}

// A late declaration needs the same owner for its reactions and lazy index.
// Re-enter the existing region so disposal also removes the new links.
export function declareRelation<T extends object>(
  inputs: readonly object[],
  create: () => T,
): T {
  const owner = interfaceOwner(inputs);
  if (!owner) return create();
  const region = owner.region.deref();
  if (!region || !isLive(owner)) throw Error('Model region has been released');
  const value = projectionOwner
    ? withModelRegion(region, owner, create)
    : project(region, owner, create);
  return ownInterface(value, owner);
}

// Keep attempts observable on the public event. Check the command owner
// before mapping payloads, reading selectors or writing to a shared model.
export function commandClock<T>(
  event: Event<T>,
  inputs: readonly Store<unknown>[] = [],
  access?: ProjectionOwner | undefined,
): Event<T> {
  if (!projectionOwner && !inputs.length && !access) return event;
  const allowed = bindingGuard(inputs);
  return event.filter({ fn: () => hasLiveOwners(access) && allowed() });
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
  const available = bindingGuard([$id]);
  return () => available();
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

type Project = <T>(
  create: () => T,
  region?: 'owner' | 'caller' | 'child' | 'binding' | 'attempt',
  inputs?: readonly Store<unknown>[],
) => T;

function scopeReleased(scope: WeakRef<Scope> | undefined): boolean {
  return scope !== undefined && !scope.deref();
}

export function ownedSelector($store: Store<unknown>): boolean {
  return selectorOwner($store) !== undefined;
}

export function projectionFactory(
  kind?: 'view',
  upstream?: ProjectionOwner,
): Project {
  // The parent can be prepared before the first withRegion(home, ...) call.
  const home = createNode({ regional: true, meta: { isRegion: true } });
  // A relation index or extension view can be built after prepare.
  // Its read hooks are independent of the model's write reactions.
  const owner =
    kind === 'view' && projectionOwner
      ? {
          ...(upstream ?? projectionOwner),
          projection: new LocalProjection(),
        }
      : projectionOwner;
  return (create, region = 'owner', inputs = []) => {
    // A refinement declared after the description may still depend on a
    // selector local to that description. Keep it in the selector's region.
    if (home.scope === null) throw Error('Model region has been released');
    if (scopeReleased(owner?.scope))
      throw Error('Model scope has been released');
    // Dispose the delivery route with the selection, but keep public
    // subscribers alive regardless of who first requested the event.
    if (region === 'attempt') return publicUnit(owner, create);
    if (region === 'binding' && !owner && !projectionOwner)
      return withGlobalDefaults(create);
    const dependency = inputs.length
      ? joinOwners([upstream, ...inputs.map(selectorOwner)])
      : upstream;
    if (!projectionOwner && !owner && dependency) {
      const region = dependency.region.deref();
      if (!region || !isLive(dependency))
        throw Error('Model region has been released');
      return project(
        region,
        { ...dependency, projection: new LocalProjection() },
        create,
      );
    }
    if (
      region === 'child' ||
      region === 'owner' ||
      (owner && !projectionOwner)
    ) {
      if (region === 'owner' || !owner) return project(home, owner, create);
      return project(
        home,
        {
          ...joinOwners([owner, dependency])!,
          projection: new LocalProjection(),
        },
        create,
      );
    }
    if (!projectionOwner) return withGlobalDefaults(create);
    // Both private and shared bindings depend on the caller and the source.
    const caller: ProjectionOwner = {
      ...joinOwners([projectionOwner, owner, dependency])!,
    };
    caller.projection = new LocalProjection();
    const binding = createNode({ regional: true, meta: { isRegion: true } });
    return project(binding, caller, create);
  };
}

// The public map outlives the description. Keep its callback outside the
// construction closure so it cannot retain the private graph.
function identity<T>(value: T): T {
  return value;
}

function project<T>(
  home: Node,
  owner: ProjectionOwner | undefined,
  create: () => T,
): T {
  const start = home.family.links.length;
  const projection = owner?.projection;
  // Internal lifecycle routes still deliver the captured deletion while
  // their own region closes. Public stores also track the first owner.
  let upstream = !projectionOwner ? owner : owner?.source;
  let value: T;
  try {
    const initialize = projection ? withBindingDefaults : withGlobalDefaults;
    value = initialize(() => withModelRegion(home, owner, create));
    if (projection && is.store(value)) upstream = owner;
  } finally {
    const bound = hasBindings(home);
    if (projection || owner?.source || bound) {
      const graph = owned(home, start);
      const added = projection?.reserve(graph.members) ?? graph.members;
      if (owner) {
        for (const { meta } of added)
          if (meta.op === 'store') selectorOwners.set(meta, owner);
      }
      if (projection) {
        localRefs(added, projection.ids);
        if (upstream) trackSources(projection, upstream);
        projection.track(
          added,
          owner.scope,
          upstream ? () => liveIn(upstream, owner.scope?.deref()) : undefined,
          // A local deleted handler may be the first reader. Its own
          // region is readable until disposal, while writes stay closed.
          upstream === owner && isLive(owner)
            ? () =>
                owner.region.deref()?.scope != null &&
                liveIn(owner.source, owner.scope?.deref())
            : undefined,
        );
      }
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
  if (!projection || !is.store(value)) return value;
  return publicUnit(owner, () =>
    publicProjection(() => value.map(identity)),
  ) as T;
}

function addressClosed(owner: ProjectionOwner) {
  return !isLive(owner) || !owner.region.deref();
}

// The address and its combine with the shared rows must subscribe in
// the same region. Only their public values outlive the address owner.
export function bindingState<T>(
  $id: Store<string | null>,
  $rows: Store<Record<string, T>>,
): Store<T | null> {
  const owner = selectorOwner($id);
  if (owner && addressClosed(owner)) return $id.map(() => null);
  const create = () =>
    combine($id, $rows, (key, rows) =>
      key !== null && Object.hasOwn(rows, key) ? rows[key]! : null,
    );
  return owner
    ? projectionFactory(undefined, owner)(create, 'caller')
    : create();
}

// A binding created during an instance description belongs to that caller.
// Only late access to a child needs to re-enter the parent's region.
export function instanceBinding<R>(
  create: ($id: Store<string | null>, $publicId: Store<string | null>) => R,
  inModel: Project,
  access?: ProjectionOwner,
): (id: AtId) => R {
  type Cache = { keys: Map<string, R>; selectors: WeakMap<object, R> };
  const owners = new WeakMap<object, Cache>();
  const root = {};
  function at(id: AtId): R {
    const owner = projectionOwner?.signal ?? root;
    let cache = owners.get(owner);
    if (!cache) {
      cache = { keys: new Map(), selectors: new WeakMap() };
      owners.set(owner, cache);
    }
    const cached =
      typeof id === 'string' ? cache.keys.get(id) : cache.selectors.get(id);
    if (cached !== undefined) return cached;
    const binding = inModel(
      () => {
        // A binding needs its own read hook. Commands must read the source
        // directly, before map runs on an unbatched selection change.
        const $source =
          typeof id === 'string'
            ? createStore<string | null>(id, { serialize: 'ignore' })
            : id;
        function publicId() {
          const $visible = $source.map(value => value);
          if (projectionOwner?.projection) {
            // A literal address is private to this binding. A selector
            // supplied by the caller can still be in use elsewhere.
            if (typeof id === 'string')
              projectionOwner.projection.ids.add(
                nodeOf($source).meta.stateRef.id,
              );
            const ref = nodeOf($visible).meta.stateRef;
            // LocalProjection refreshes the global value only when every
            // owner is global and live. A foreign fallback stays hidden.
            ref.initial = null;
            ref.current = null;
          }
          return $visible;
        }
        // Keep commands in the caller's region. An extension restricts
        // the public address without changing its inherited commands.
        const source =
          typeof id === 'string' && !access
            ? projectionOwner
            : joinOwners([access, projectionOwner, selectorOwner($source)]);
        if (!source)
          return create($source, typeof id === 'string' ? publicId() : $source);
        if (addressClosed(source)) {
          // Inherited commands can remain live, but a closed address
          // must never subscribe to the shared row dictionary.
          const $closed = createStore<string | null>(null, {
            serialize: 'ignore',
          });
          selectorOwners.set(nodeOf($closed).meta, source);
          return create($source, $closed);
        }
        const visible = projectionFactory(undefined, source);
        return create($source, visible(publicId, 'caller'));
      },
      'binding',
      typeof id === 'string' ? [] : [id],
    );
    if (typeof id === 'string') cache.keys.set(id, binding);
    else cache.selectors.set(id, binding);
    return binding;
  }
  return at;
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
  // Live refs own their inputs. A cached guard can outlive that chain
  // after disposal, so it must not keep private defaults alive.
  const inputs = selectorInputs(source).map(meta => new WeakRef(meta));
  const available = () =>
    inputs.every(input => {
      const meta = input.deref();
      if (!meta || meta.stateRef === null || closingStores.has(meta))
        return false;
      return hasLiveOwners(selectorOwners.get(meta));
    });
  selectorGuards.set(node, available);
  return available;
}

// A map or combine created later has no owner of its own.
function selectorOwner($store: Store<unknown>) {
  const { meta } = nodeOf($store);
  if (!meta.stateRef) return selectorOwners.get(meta);
  return joinOwners([
    selectorOwners.get(meta),
    ...selectorInputs(meta.stateRef).map(input => selectorOwners.get(input)),
  ]);
}
function selectorInputs(source: StateRef) {
  const refs = new Set([source]);
  const inputs: Node['meta'][] = [];
  for (const ref of refs) {
    const { meta } = ref as StateRef & { meta?: Node['meta'] };
    if (meta) inputs.push(meta);
    for (const op of ref.before ?? []) {
      if (op.from) refs.add(op.from);
    }
  }
  return inputs;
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
  if (!validSaved(row)) throw TypeError('Invalid instance snapshot');
  // Constructing a chain of map/combine inside an active fork can cache
  // intermediate values. Invalidate this unpublished region before decoding.
  const ids = stateRefIds.get(region) ?? localRefs(owned(region).members);
  for (const id of ids) delete fork.reg[id];
  for (const { key, group, node, codec } of inputs) {
    const values = row[group];
    if (!values || !Object.hasOwn(values, key)) continue;
    const ref: StateRef = node.meta.stateRef;
    const raw = values[key];
    const decoded = codec?.read ? codec.read(raw) : raw;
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
    if (!codec && signals.includes(ref.current)) continue;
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
  signals: AbortSignal[],
  owner: ProjectionOwner,
): { schema: Schema; inputs: Input[] } {
  const graph = owned(region);
  const { members, containers } = graph;
  const inputs = signals.length ? collectInputs(members, fields, signals) : [];
  if (scope) trackStateRefs(graph, stateRefIds.get(region));

  bindSubscriptions(region, graph, scope);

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
      if (!selectorOwners.has(node.meta)) selectorOwners.set(node.meta, owner);
      delete node.meta.storeChange;
      delete node.meta.warnSerialize;
      delete node.meta.stateRef.sid;
    }
  }
  for (const [key, unit] of Object.entries(fields)) {
    if (reservedField(key)) throw Error('Reserved model field: ' + key);
    if (nested.has(unit)) {
      schema.set(key, 'model');
      continue;
    }
    if (!(is.store(unit) || is.effect(unit) || is.event(unit)))
      throw Error('Expected a local store, event or effect: ' + key);
    const node = nodeOf(unit);
    if (
      node.scope === null ||
      (!members.has(node) && publicOwners.get(node) !== owner.signal)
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
  const runFx = withRegion(region, () =>
    createEffect<P, D, F>(params => {
      if (owner && !hasLiveOwners(owner)) throw abortError();
      return handler(params);
    }),
  );
  const ids = localRefs(owned(region).members);
  const pending = new Set<WeakRef<Fork>>();
  const discarded =
    owner &&
    new FinalizationRegistry<WeakRef<Fork>>(ref => pending.delete(ref));
  const refs = new WeakMap<Fork, WeakRef<Fork>>();
  function release(scope: Fork) {
    for (const id of ids) delete scope.reg[id];
    const ref = refs.get(scope);
    // A later pending.getState() can recreate the refs before disposal.
    if (!owner && ref) pending.delete(ref);
  }
  if (owner) {
    // Reject a dead effect before running its disconnected handler.
    const node = nodeOf(runFx);
    node.seq.unshift(effectGuard(() => isLive(owner)));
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
          if (!refs.has(scope)) discarded?.register(scope, ref);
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

export type DisposalMode = 'delete' | 'rollback';
export function dispose(
  region: Node,
  owner: Scope | undefined,
  mode: DisposalMode,
): void {
  const users = dependents.get(region);
  if (users) {
    dependents.delete(region);
    LocalProjection.invalidate(users, mode === 'delete');
  }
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
  access?: ProjectionOwner,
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
      ...selectionSteps($id, undefined, access),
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

function selectionSteps(
  $id: Store<string | null>,
  $captured?: CapturedId,
  access?: ProjectionOwner,
) {
  const allowed = bindingGuard([$id]);
  const available = access ? () => hasLiveOwners(access) && allowed() : allowed;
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
    access?: ProjectionOwner | undefined;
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
      ...(selector
        ? selectionSteps(selector, options?.captured, options?.access)
        : []),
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
};

export function port(name: string): Port {
  const event = createEvent<any>(name);
  const source = createEvent<any>();
  const bridge = createNode({
    parent: [source],
    child: [event],
    regional: true,
  });
  // Also reject direct JavaScript launches targeting the public event.
  nodeOf(event).seq.unshift(
    step.filter({ fn: (_, __, stack) => stack.parent?.node === bridge }),
  );
  Object.assign(event, { targetable: false });
  nodeOf(event).meta.derived = true;
  return { event, source };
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

// Fork values initialize refs directly. No runtime launch may change the seed,
// even before a lazy reader has initialized the model.
export function forkSeed<S>($writer: StoreWritable<S>): StoreWritable<S> {
  const $seed = createStore($writer.defaultState, {
    serialize: 'ignore',
    skipVoid: false,
  });
  nodeOf($seed).seq.unshift(step.filter({ fn: () => false }));
  const ref: StateRef = nodeOf($writer).meta.stateRef;
  (ref.before ??= []).push({ type: 'map', from: nodeOf($seed).meta.stateRef });
  return $seed;
}
