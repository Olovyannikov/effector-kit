import {
  clearNode,
  createNode,
  createStore,
  fork,
  launch,
  scopeBind,
  step,
  type Node,
  type Scope,
  type StateRef,
  type Store,
} from 'effector';

// Effector 23 enqueues clock.next in declaration order. Moving a listener to
// additionalLinks would put it after every unbatched sample on that clock.
// Keep a position in next and let each fork own the actual subscription.
type Registry = Record<string, unknown>;
type RegisteredScope = Scope & { reg: Registry };

type Routes = WeakMap<Node, Node> & {
  registry?: WeakRef<Registry>;
  released?: Set<string>;
};

const $routes = createStore(null, { serialize: 'ignore' }).map(
  (): Routes => new WeakMap(),
);
type Group = {
  next: Node[];
  listeners: WeakMap<Routes, Set<Node>>;
  users: number;
};
const groups = new WeakMap<Node, Group>();
function routesFor(scope?: Scope) {
  // Effector selects the current fork before reading a node's steps.
  // eslint-disable-next-line effector/no-getState
  const routes = scope ? scope.getState($routes) : $routes.getState();
  if (scope && (!routes.registry || routes.released)) {
    const { reg } = scope as RegisteredScope;
    routes.registry ??= new WeakRef(reg);
    if (routes.released) {
      for (const id of routes.released) delete reg[id];
      delete routes.released;
    }
  }
  return routes;
}

// A long-lived binding can be read by many short-lived request forks.
const discardedReaders = new FinalizationRegistry<{
  forks: Set<WeakRef<Routes>>;
  ref: WeakRef<Routes>;
}>(({ forks, ref }) => forks.delete(ref));
const routesRef: StateRef = ($routes as typeof $routes & { graphite: Node })
  .graphite.meta.stateRef;

// Root projections have no first-read hook. Their combine inputs must
// already reflect the global graph, even when constructed in a fork.
export const withGlobalDefaults: <T>(create: () => T) => T = scopeBind(
  <T>(create: () => T) => create(),
  { safe: true },
);

export function withBindingDefaults<T>(create: () => T): T {
  return withGlobalDefaults(() => scopeBind(create, { scope: fork() })());
}

// A global read bypasses the fork's before steps. On first use, bring
// map inputs and combine's private shape up to date without emitting events
// for writes made before the subscription.
function refreshGlobal(ref: StateRef) {
  for (const op of ref.before ?? []) {
    if (op.type !== 'map' || !op.from || op.from === routesRef) continue;
    const source = op.from;
    if (source.type === 'list' || source.type === 'shape') {
      const shape = Array.isArray(source.current)
        ? [...source.current]
        : { ...source.current };
      for (const field of source.before ?? []) {
        if (field.type === 'field') shape[field.field] = field.from.current;
      }
      source.current = shape;
    }
    ref.current = op.fn ? op.fn(source.current) : source.current;
  }
}

// Effector keeps a store's default for its whole lifetime. Build public
// projections against empty inputs, then initialize the live global value.
export function publicProjection<T>(create: () => Store<T>): Store<T> {
  const $store = withBindingDefaults(create);
  refreshGlobal(
    ($store as Store<T> & { graphite: Node }).graphite.meta.stateRef,
  );
  return $store;
}

// A projection belongs to one instance. A direct scope.getState can run
// outside any launch, so resolve the reader through Effector's own before
// step. Keep the original steps visible to dependency discovery.
const projections = new WeakMap<Node, LocalProjection>();
// Effector caches even a direct read of an empty store. Leave only the
// empty default and queue that cache entry for the next scoped operation.
function releasePublicRef(ref: StateRef) {
  const { id, initial } = ref as StateRef & { initial: unknown };
  ref.current = initial;
  ref.before = [
    {
      type: 'map',
      from: routesRef,
      fn: (routes: Routes) => {
        (routes.released ??= new Set()).add(id);
        return initial;
      },
    },
  ];
}

export class LocalProjection {
  readonly ids: Set<string> = new Set<string>();
  private readonly forks = new Set<WeakRef<Routes>>();
  private readonly readers = new WeakSet<Routes>();
  private remember(routes: Routes) {
    if (this.readers.has(routes)) return;
    this.readers.add(routes);
    const ref = new WeakRef(routes);
    this.forks.add(ref);
    discardedReaders.register(routes, { forks: this.forks, ref }, this);
  }
  private readonly globals = new Set<WeakRef<StateRef>>();
  private readonly publicRefs = new Set<WeakRef<StateRef>>();
  expose(ref: StateRef): void {
    this.ids.add(ref.id);
    this.publicRefs.add(new WeakRef(ref));
  }
  reserve(members: Set<Node>): Set<Node> {
    const added = new Set<Node>();
    for (const node of members)
      if (!projections.has(node)) {
        projections.set(node, this);
        added.add(node);
      }
    return added;
  }
  private owner: WeakRef<Scope> | undefined;
  private dependencies?: Map<
    Set<WeakRef<LocalProjection>>,
    WeakRef<LocalProjection>
  >;
  dependOn(users: Set<WeakRef<LocalProjection>>): void {
    this.dependencies ??= new Map();
    if (this.dependencies.has(users)) return;
    const ref = new WeakRef(this);
    users.add(ref);
    this.dependencies.set(users, ref);
  }
  private outputs?: Set<WeakRef<Node>>;
  private invalidated = false;
  static invalidate(
    users: Set<WeakRef<LocalProjection>>,
    publish: boolean,
  ): void {
    // An address and its row can have separate projections. Reset all
    // outputs in one launch per scope before evicting their cached refs.
    const batches = new Map<
      Scope | undefined,
      { target: Node[]; params: unknown[] }
    >();
    const pending: LocalProjection[] = [];
    for (const user of users) {
      const projection = user.deref();
      if (!projection) continue;
      // Local deleted handlers have finished. A reset notification can
      // now be the first reader of another projection in the same batch.
      projection.invalidated = true;
      pending.push(projection);
      const scope = projection.scope;
      if (!publish || (projection.owner && !scope)) continue;
      for (const weak of projection.outputs ?? []) {
        const node = weak.deref();
        const ref = node?.meta.stateRef;
        if (!node || !ref) continue;
        const cached = scope
          ? (scope.reg[ref.id] as StateRef | undefined)
          : ref;
        if (!cached || cached.current === ref.initial) continue;
        let batch = batches.get(scope);
        if (!batch) {
          batch = { target: [], params: [] };
          batches.set(scope, batch);
        }
        batch.target.push(node);
        batch.params.push(ref.initial);
      }
      projection.outputs?.clear();
    }
    for (const [scope, batch] of batches)
      launch({ ...batch, ...(scope && { scope }) });
    for (const projection of pending) {
      const scope = projection.scope;
      if (scope) for (const id of projection.ids) delete scope.reg[id];
      projection.release();
    }
  }
  private get scope(): RegisteredScope | undefined {
    return this.owner?.deref() as RegisteredScope | undefined;
  }
  available: (() => boolean) | undefined;
  track(
    members: Set<Node>,
    owner: WeakRef<Scope> | undefined,
    available?: () => boolean,
    readable: (() => boolean) | undefined = available,
  ): void {
    this.available = available;
    this.owner = owner;
    const remember = this.remember.bind(this);
    const canRead = () => !this.invalidated && (!readable || readable());
    const local = owner?.deref();
    const expected = local && new WeakRef(routesFor(local));
    // Local inputs bypass the shared clock dispatcher. Check the owners
    // again when the computation runs, including already queued updates.
    const guard = available && step.filter({ fn: available });
    for (const node of members) {
      const { meta, seq } = node;
      if (guard && (meta.op === 'map' || meta.op === 'combine'))
        seq.unshift(guard);
      if (meta.op !== 'store') continue;
      const ref: StateRef = meta.stateRef;
      if (!owner && (!available || available())) {
        refreshGlobal(ref);
        this.globals.add(new WeakRef(ref));
      }
      const original = ref.before?.slice() ?? [];
      // Scoped defaults come from an empty graph. A global instance also
      // needs the empty value in every fork.
      if (!original.length) continue;
      if (available) (this.outputs ??= new Set()).add(new WeakRef(node));
      const initial = (ref as StateRef & { initial: unknown }).initial;
      const before = original.slice();
      Object.defineProperty(before, 'forEach', {
        value(visit: (op: (typeof original)[number]) => void) {
          let allowed = false;
          visit({
            type: 'map',
            from: routesRef,
            fn: (routes: Routes) => {
              allowed = expected?.deref() === routes && canRead();
              if (!allowed) remember(routes);
              return initial;
            },
          });
          if (allowed) original.forEach(visit);
        },
      });
      ref.before = before;
    }
  }
  release(): void {
    // The guard can close over the description's private input stores.
    // A surviving public handle needs only a permanently closed route.
    this.available = () => false;
    for (const weak of this.publicRefs) {
      const ref = weak.deref();
      if (ref) releasePublicRef(ref);
    }
    this.publicRefs.clear();
    if (this.dependencies) {
      for (const [users, ref] of this.dependencies) users.delete(ref);
      this.dependencies.clear();
    }
    for (const weak of this.globals) {
      const ref = weak.deref();
      if (ref) ref.current = (ref as StateRef & { initial: unknown }).initial;
    }
    this.globals.clear();
    discardedReaders.unregister(this);
    for (const ref of this.forks) {
      const routes = ref.deref();
      if (!routes) continue;
      const registry = routes.registry?.deref();
      if (registry) {
        for (const id of this.ids) delete registry[id];
      } else {
        // A direct getState in a fresh fork exposes only the routing table.
        // Its first model write supplies the registry for deferred cleanup.
        routes.released ??= new Set();
        for (const id of this.ids) routes.released.add(id);
      }
    }
    this.forks.clear();
  }
}

export function recordScope(scope: Scope): void {
  routesFor(scope);
}
export function currentRoutes(scope?: Scope): object {
  return scope ? routesFor(scope) : routesFor();
}
export function ownsCurrentRoutes(owner: WeakRef<Scope> | undefined): boolean {
  const scope = owner?.deref();
  return owner
    ? !!scope && routesFor(scope) === routesFor()
    : routesRef.current === routesFor();
}

function remove(nodes: Node[], node: Node) {
  const index = nodes.indexOf(node);
  if (index >= 0) nodes.splice(index, 1);
}

// Effector 23 dispatches with next.forEach. Expand each contiguous run
// at its original position, without inserting a scheduling step. Array
// operations used by graph construction and clearNode still see real edges.
// A group has only weak keys, so a busy shared clock cannot retain a fork.
function dispatch(
  this: Node[],
  visit: (node: Node, index: number, nodes: Node[]) => void,
  receiver?: unknown,
) {
  let index = 0;
  let routes: Routes | undefined;
  for (const edge of this) {
    const group = groups.get(edge);
    if (!group) {
      visit.call(receiver, edge, index++, this);
      continue;
    }
    const active = group.listeners.get((routes ??= routesFor()));
    if (active)
      for (const node of active) {
        const available = projections.get(node)?.available;
        if (!available || available())
          visit.call(receiver, node, index++, this);
      }
  }
}

function subscribe(
  next: Node[],
  index: number,
  routes: Routes,
  node: Node,
): Node {
  let edge = next[index - 1];
  let group = edge && groups.get(edge);
  if (!edge || !group) {
    edge = createNode();
    group = { next, listeners: new WeakMap(), users: 0 };
    groups.set(edge, group);
    next[index] = edge;
    if (!Object.hasOwn(next, 'forEach'))
      Object.defineProperty(next, 'forEach', {
        value: dispatch,
        configurable: true,
        writable: true,
      });
  } else next.splice(index, 1);
  const local = group.listeners.get(routes) ?? new Set<Node>();
  group.listeners.set(routes, local);
  local.add(node);
  group.users++;
  return edge;
}

// Only the instance owns the executable node. Its owners need access to the
// same edges during clearNode, but a shared owner must not retain an SSR fork.
type Subscription = {
  link: Node;
  parents: { parent: WeakRef<Node>; index: number; external: boolean }[];
  positions: { edge: WeakRef<Node>; node: WeakRef<Node> }[];
};
type Bindings = {
  routes: Routes;
  entries: Set<Subscription>;
  members: WeakSet<Node>;
  projections: Set<LocalProjection>;
};
const bindings = new WeakMap<Node, Bindings>();
const links = new WeakMap<Node, Subscription>();

export function hasBindings(region: Node): boolean {
  return bindings.has(region);
}

function subscription(
  owner: WeakRef<Bindings>,
  op: string,
  sourceCache: boolean,
  localTrigger?: string,
): Subscription {
  const empty = createNode();
  const current = () => owner.deref()?.routes.get(entry.link);
  const entry: Subscription = {
    parents: [],
    positions: [],
    link: {
      ...empty,
      // Effector 23 uses these arrays and family.triggers to distinguish
      // extracting one edge from clearing the entire link. Preserve duplicates
      // when a unit is both the source and a destination of the same sample.
      get next() {
        const node = current();
        if (!node) return empty.next;
        // A sample's source cache lists destinations only in family.links.
        // During region extraction it must follow the surviving destinations
        // just like the main link. Never enqueue those targets on source updates.
        return sourceCache ? node.family.links.slice() : node.next;
      },
      get family() {
        return current()?.family ?? empty.family;
      },
      meta: {
        op,
        get onTrigger() {
          // A local trigger or store identifies the instance even after await.
          return localTrigger ?? routesFor().get(entry.link)?.meta.onTrigger;
        },
      },
      get scope() {
        return empty.scope;
      },
      set scope(value) {
        // Effector assigns null when it has decided to clear this link.
        empty.scope = value;
        const live = owner.deref();
        if (value !== null || !live?.entries.delete(entry)) return;
        const node = live.routes.get(entry.link);
        release(entry, live.routes);
        if (node) clearNode(node);
      },
    },
  };
  links.set(entry.link, entry);
  return entry;
}

// The order of family links controls teardown only. Move the last registered
// link into a vacant slot, leaving next (delivery order) untouched. Effector
// can also remove links directly, so verify both positions before swapping.
function unlink(parent: Node, index: number, link: Node) {
  const family = parent.family.links;
  const last = family.length - 1;
  if (family[index] !== link) {
    remove(family, link);
    return;
  }
  if (index !== last) {
    const tail = family[last]!;
    const moved = links
      .get(tail)
      ?.parents.find(
        slot => slot.index === last && slot.parent.deref() === parent,
      );
    if (!moved) {
      family.splice(index, 1);
      return;
    }
    family[index] = tail;
    moved.index = index;
  }
  family.pop();
}

function release(entry: Subscription, routes?: Routes) {
  const executable = routes?.get(entry.link);
  routes?.delete(entry.link);
  for (const slot of entry.parents) {
    const parent = slot.parent.deref();
    if (!parent) continue;
    unlink(parent, slot.index, entry.link);
    if (slot.external && executable) remove(executable.family.owners, parent);
  }
  links.delete(entry.link);
  for (const ref of entry.positions) {
    const link = ref.edge.deref();
    if (!link) continue;
    const group = groups.get(link);
    if (!group) continue;
    const node = ref.node.deref();
    if (routes && node) group.listeners.get(routes)?.delete(node);
    if (--group.users) continue;
    remove(group.next, link);
    groups.delete(link);
    if (!group.next.some(edge => groups.has(edge)))
      Reflect.deleteProperty(group.next, 'forEach');
  }
}

// The registry may outlive both the region and its fork. Entries only point
// back to their owners through weak references.
function releaseAll(entries: Set<Subscription>, routes?: Routes) {
  for (const entry of entries) release(entry, routes);
  entries.clear();
}

function releaseBindings(
  live: Pick<Bindings, 'entries' | 'projections'>,
  routes?: Routes,
) {
  releaseAll(live.entries, routes);
  for (const projection of live.projections) projection.release();
  live.projections.clear();
}
const abandoned = new FinalizationRegistry<
  Pick<Bindings, 'entries' | 'projections'>
>(releaseBindings);

// A shared store owns the effect created by attach. The instance must keep
// that effect callable even when the shared store is cleared. For map and
// combine only the input link should be cleared, never its local output.
function protectLocalUnits(node: Node, members: WeakSet<Node>) {
  if (node.meta.attached) {
    for (const parent of node.family.owners) {
      if (!members.has(parent)) remove(parent.family.links, node);
    }
    return false;
  }
  if (node.meta.op === 'map' || node.meta.op === 'combine') {
    for (const target of node.next) {
      remove(node.family.links, target);
      remove(target.family.owners, node);
    }
  }
  return true;
}

export function bindSubscriptions(
  region: Node,
  graph: { members: Set<Node>; containers: Set<Node> },
  scope?: Scope,
): void {
  // Lazy projections join the same fork routes and cleanup as the instance.
  // Remember earlier members so their links stay local on later calls.
  const live = bindings.get(region) ?? {
    routes: routesFor(scope),
    entries: new Set<Subscription>(),
    members: new WeakSet<Node>(),
    projections: new Set<LocalProjection>(),
  };
  const { routes, entries, members } = live;
  for (const container of graph.containers) bindings.set(container, live);
  for (const node of graph.members) members.add(node);
  const owner = new WeakRef(live);
  for (const node of graph.members) {
    if (node === region) continue;
    const { owners, links } = node.family;
    const projection = projections.get(node);
    if (projection) live.projections.add(projection);
    const external = (parent: Node) => !members.has(parent);
    if (owners.some(external)) {
      if (!protectLocalUnits(node, members)) continue;
      const sourceCache =
        node.meta.op === 'sample' && !node.next.length && links.length > 1;
      if (owners.some(parent => parent.scope === null)) {
        throw Error('Cannot subscribe to a cleared Effector unit');
      }
      const trigger = node.meta.onTrigger;
      const local =
        trigger &&
        owners.some(
          parent =>
            members.has(parent) &&
            (parent.id === trigger || parent.meta.op === 'store'),
        );
      const entry = subscription(
        owner,
        node.meta.op,
        sourceCache,
        local ? trigger : undefined,
      );
      entries.add(entry);
      routes.set(entry.link, node);
      for (const parent of owners) {
        if (external(parent)) {
          const index = parent.next.indexOf(node);
          if (index >= 0) {
            const edge = subscribe(parent.next, index, routes, node);
            entry.positions.push({
              edge: new WeakRef(edge),
              node: new WeakRef(node),
            });
          }
        } else if (!parent.meta.op) {
          // Keep the region's strong ownership of the executable node.
          continue;
        }
        const index = parent.family.links.lastIndexOf(node);
        if (index < 0) continue;
        parent.family.links[index] = entry.link;
        entry.parents.push({
          parent: new WeakRef(parent),
          index,
          external: external(parent),
        });
      }
    }
    for (const target of links) {
      if (!members.has(target)) remove(target.family.owners, node);
    }
  }
  if (scope && (entries.size || graph.containers.size > 1))
    abandoned.register(
      scope,
      { entries, projections: live.projections },
      region,
    );
}

// Stop shared clocks before abort. Keep the last store values until local
// deleted handlers have run and disposal can release the projections.
export function detachSubscriptions(region: Node): void {
  const live = bindings.get(region);
  if (live) releaseAll(live.entries, live.routes);
}

export function unbindSubscriptions(region: Node): void {
  const live = bindings.get(region);
  if (!live) return;
  abandoned.unregister(region);
  bindings.delete(region);
  releaseBindings(live, live.routes);
}
