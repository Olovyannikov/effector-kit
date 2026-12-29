import {
  clearNode,
  createNode,
  createStore,
  fork,
  scopeBind,
  step,
  type Node,
  type Scope,
  type StateRef,
} from 'effector';

// Effector 23 enqueues clock.next in declaration order. Moving a listener to
// additionalLinks would put it after every unbatched sample on that clock.
// Keep a position in next and let each fork own the actual subscription.
type Registry = Record<string, unknown>;
type GlobalRef = StateRef & { initial: unknown };
type Routes = WeakMap<Node, Node> & {
  registry?: WeakRef<Registry>;
  released?: Set<string>;
};
const $routes = createStore(null, { serialize: 'ignore' }).map(
  (): Routes => new WeakMap(),
);
const positions = new WeakMap<
  Node,
  { next: Node[]; users: number; shared: boolean }
>();

function routesFor(scope?: Scope) {
  // Effector selects the current fork before reading a node's steps.
  // eslint-disable-next-line effector/no-getState
  const routes = scope ? scope.getState($routes) : $routes.getState();
  if (scope && !routes.registry) {
    const { reg } = scope as Scope & { reg: Registry };
    routes.registry = new WeakRef(reg);
    if (routes.released) {
      for (const id of routes.released) delete reg[id];
      delete routes.released;
    }
  }
  return routes;
}

// A binding built from a shared root can be used in a second fork. Only
// subscribe that fork after it reads a store or sends a command through the
// binding. The instance that built it still owns its lifetime.
const projections = new WeakMap<Node, SharedProjection>();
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

// Only suppress subscriptions when computing instance-owned defaults.
let building = 0;
export function withLocalDefaults<T>(create: () => T): T {
  return withGlobalDefaults(() => {
    building++;
    try {
      return create();
    } finally {
      building--;
    }
  });
}

// A scoped binding must not save a live row as its permanent defaultState.
// Let Effector compute defaults in an empty scope, then initialize the real
// reader from its own inputs. The temporary scope never subscribes.
export function withBindingDefaults<T>(create: () => T): T {
  return withLocalDefaults(() => scopeBind(create, { scope: fork() })());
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

export class SharedProjection {
  readonly ids: Set<string> = new Set();
  readonly readers: WeakSet<Routes> = new WeakSet();
  private readonly forks = new Set<WeakRef<Routes>>();
  private readonly globalRefs = new Set<WeakRef<GlobalRef>>();

  constructor(private readonly parent?: SharedProjection) {}

  static has(node: Node): boolean {
    return projections.has(node);
  }

  subscribe(scope: Scope | undefined): void {
    this.open(routesFor(scope));
  }

  private open(routes: Routes) {
    if (this.readers.has(routes)) return;
    this.readers.add(routes);
    this.parent?.open(routes);
    if (routes === routesRef.current) {
      // Resolve the inputs of each store before its first global command.
      for (const weak of this.globalRefs) {
        const ref = weak.deref();
        if (ref) void ref.current;
      }
      return;
    }
    const ref = new WeakRef(routes);
    this.forks.add(ref);
    discardedReaders.register(routes, { forks: this.forks, ref }, this);
  }

  private watchGlobal(ref: GlobalRef, immediate: boolean) {
    this.globalRefs.add(new WeakRef(ref));
    if (immediate || this.readers.has(routesRef.current)) {
      refreshGlobal(ref);
      return;
    }
    const initial = ref.current;
    const set = (value: unknown) =>
      Object.defineProperty(ref, 'current', {
        value,
        writable: true,
        configurable: true,
        enumerable: true,
      });
    // A dependent store can read an input before the loop in open reaches
    // it. Restore the ordinary data property once, in dependency order.
    Object.defineProperty(ref, 'current', {
      configurable: true,
      get: () => {
        if (building) return initial;
        if (!this.readers.has(routesRef.current)) {
          this.open(routesRef.current);
        } else {
          set(initial);
          refreshGlobal(ref);
        }
        return ref.current;
      },
      set,
    });
  }

  reserve(members: Set<Node>): Set<Node> {
    const added = new Set<Node>();
    for (const node of members) {
      if (projections.has(node)) continue;
      projections.set(node, this);
      added.add(node);
    }
    return added;
  }

  track(members: Set<Node>, mode: 'scoped' | 'global' | 'local'): void {
    for (const node of members) {
      const { op, stateRef, derived } = node.meta;
      if (op === 'store') {
        if (mode !== 'local') this.watchGlobal(stateRef, mode === 'global');
        // scope.getState initializes refs without launching the store. Read
        // the fork's routing table before Effector's own map/combine steps.
        const initial = stateRef.initial;
        (stateRef.before ??= []).unshift({
          type: 'map',
          from: routesRef,
          fn: (routes: Routes) => {
            if (!building) this.open(routes);
            return initial;
          },
        });
      } else if (op === 'effect' || (op === 'event' && !derived)) {
        node.seq.unshift(
          step.compute({
            fn: (value, _, stack) => {
              this.subscribe(stack.scope);
              return value;
            },
          }),
        );
      }
    }
  }

  release(): void {
    discardedReaders.unregister(this);
    // clearNode disconnects the graph but leaves current on a saved store.
    // Drop the last global snapshot without notifying listeners.
    for (const weak of this.globalRefs) {
      const ref = weak.deref();
      if (ref) ref.current = ref.initial;
    }
    this.globalRefs.clear();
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

// Self-relations run inside a reducer, without a clock edge to isolate.
// The same routing table identifies the active fork during setup and writes.
export function currentRoutes(): object {
  return routesFor();
}

type Shared = { node: WeakRef<Node>; readers: WeakSet<Routes> };
function createPosition(next: Node[], shared?: Shared): Node {
  const empty = createNode();
  function current() {
    const routes = routesFor();
    return (
      routes.get(position) ??
      (shared?.readers.has(routes) ? shared.node.deref() : undefined)
    );
  }
  const position: Node = {
    ...empty,
    get seq() {
      return current()?.seq ?? empty.seq;
    },
    get scope() {
      return current()?.scope ?? empty.scope;
    },
    get next() {
      return current()?.next ?? empty.next;
    },
    get meta() {
      return current()?.meta ?? empty.meta;
    },
  };
  positions.set(position, { next, users: 0, shared: !!shared });
  return position;
}

function remove(nodes: Node[], node: Node) {
  const index = nodes.indexOf(node);
  if (index >= 0) nodes.splice(index, 1);
}

// Reuse only consecutive positions after the last listener of this fork.
// Crossing a regular listener would change the order of batch: false.
function subscribe(
  next: Node[],
  index: number,
  routes: Routes,
  node: Node,
): Node {
  const projection = projections.get(node);
  let start = index;
  // Two bindings created in different forks can both be active in a third.
  // They need distinct positions even before that fork first reads them.
  while (!projection && start > 0) {
    const previous = next[start - 1]!;
    const previousPosition = positions.get(previous);
    if (!previousPosition || previousPosition.shared || routes.has(previous))
      break;
    start--;
  }
  const position =
    start < index
      ? next[start]!
      : createPosition(
          next,
          projection && {
            node: new WeakRef(node),
            readers: projection.readers,
          },
        );
  if (start < index) next.splice(index, 1);
  else next[index] = position;
  positions.get(position)!.users++;
  return position;
}

// Only the instance owns the executable node. Its owners need access to the
// same edges during clearNode, but a shared owner must not retain an SSR fork.
type Subscription = {
  link: Node;
  parents: WeakRef<Node>[];
  positions: WeakRef<Node>[];
};
type Bindings = {
  routes: Routes;
  entries: Set<Subscription>;
  members: WeakSet<Node>;
  projections: Set<SharedProjection>;
};
const bindings = new WeakMap<Node, Bindings>();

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
  return entry;
}

function release(entry: Subscription, routes?: Routes) {
  routes?.delete(entry.link);
  for (const ref of entry.parents) {
    const parent = ref.deref();
    if (parent) remove(parent.family.links, entry.link);
  }
  for (const ref of entry.positions) {
    const link = ref.deref();
    if (!link) continue;
    routes?.delete(link);
    const position = positions.get(link)!;
    if (--position.users) continue;
    remove(position.next, link);
    positions.delete(link);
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

function clearedStore(ref: StateRef & { meta?: Node['meta'] }) {
  return ref.meta?.stateRef === null;
}

function pruneSplit(node: Node) {
  // Only the dispatcher holds cases. The merge, source cache and sampling
  // joint also have op: split.
  if (node.meta.joint || !node.seq.some(step => step.type === 'compute'))
    return;

  // A match store can double as a target. Effector deduplicates owners,
  // so check the dispatcher's read before treating a target as optional.
  for (const step of node.seq) {
    if (step.type !== 'mov' || step.data.from !== 'store') continue;
    const ref = step.data.store;
    if (
      clearedStore(ref) ||
      ref.before?.some(op => op.type === 'field' && clearedStore(op.from))
    )
      return;
  }

  const removed = new Set<Node>();
  // Array clocks own both the merge and the dispatcher. Keep the latter
  // alive while the merge still has a trigger.
  const joint = node.family.links.find(link => link.meta.joint);
  const merge = joint?.family.owners.find(
    input =>
      input.meta.op === 'split' &&
      !input.seq.length &&
      input.next.includes(joint),
  );
  if (merge) {
    const clocks = merge.family.owners.filter(input =>
      input.next.includes(merge),
    );
    if (!clocks.some(clock => clock.scope !== null)) return;
    for (const clock of clocks) if (clock.scope === null) removed.add(clock);
  }

  // node.scope can be the caller's shared cases object.
  const cases = { ...node.scope };
  let live = false;
  function keep(target: { graphite: Node }) {
    if (target.graphite.scope !== null || target.graphite.next.includes(node)) {
      live = true;
      return true;
    }
    removed.add(target.graphite);
    return false;
  }
  for (const [key, value] of Object.entries(cases)) {
    if (Array.isArray(value)) {
      const targets = value.filter(keep);
      cases[key] = targets.length ? targets : undefined;
    } else if (!keep(value)) cases[key] = undefined;
  }
  if (!live) return;
  node.scope = cases;
  return removed;
}

// A cleared owner cannot notify links created later. Drop unavailable
// destinations and merged clocks at binding time. A missing required input
// stops the whole link, including when it also occurs as a destination.
function pruneCleared(node: Node, sourceCache: boolean) {
  const { owners, links } = node.family;
  let removed: Set<Node> | undefined;
  for (let i = owners.length - 1; i >= 0; i--) {
    const parent = owners[i]!;
    if (parent.scope !== null) continue;
    const targets = sourceCache ? links : node.next;
    const family = node.family as Node['family'] & { triggers: number };
    if (family.triggers > 1 && parent.next.includes(node)) {
      remove(parent.next, node);
      // Effector uses the remaining trigger count during region cleanup.
      family.triggers--;
    } else if (
      node.meta.op === 'sample' &&
      targets.length > 1 &&
      targets.includes(parent)
    ) {
      remove(node.next, parent);
      remove(links, parent);
      remove(parent.family.owners, node);
    } else {
      // One target may be listed under several cases.
      if (node.meta.op === 'split') removed ??= pruneSplit(node);
      if (!removed?.has(parent)) {
        clearNode(node);
        return false;
      }
    }
    owners.splice(i, 1);
    remove(parent.family.links, node);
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
    projections: new Set<SharedProjection>(),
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
    // Gate outgoing edges by the receiving projection. Reading a parent
    // must not activate its refinements or the instance's local reactions.
    const external = (parent: Node) => {
      if (!members.has(parent)) return true;
      const source = projections.get(parent);
      return !!source && source !== projection && parent.next.includes(node);
    };
    if (owners.some(external)) {
      if (!protectLocalUnits(node, members)) continue;
      const sourceCache =
        node.meta.op === 'sample' && !node.next.length && links.length > 1;
      if (!pruneCleared(node, sourceCache)) continue;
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
            const position = subscribe(parent.next, index, routes, node);
            routes.set(position, node);
            entry.positions.push(new WeakRef(position));
          }
        } else if (!parent.meta.op) {
          // Keep the region's strong ownership of the executable node.
          continue;
        }
        const index = parent.family.links.indexOf(node);
        if (index < 0) continue;
        parent.family.links[index] = entry.link;
        entry.parents.push(new WeakRef(parent));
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
