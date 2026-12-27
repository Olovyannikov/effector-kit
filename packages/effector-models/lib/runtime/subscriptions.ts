import {
  clearNode,
  createNode,
  createStore,
  type Node,
  type Scope,
  type StateRef,
} from 'effector';

// Effector 23 enqueues clock.next in declaration order. Moving a listener to
// additionalLinks would put it after every unbatched sample on that clock.
// Keep a position in next and let each fork own the actual subscription.
type Routes = WeakMap<Node, Node>;
const $routes = createStore(null, { serialize: 'ignore' }).map(
  (): Routes => new WeakMap(),
);
const positions = new WeakMap<Node, { next: Node[]; users: number }>();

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

const abandoned = new FinalizationRegistry<Set<Subscription>>(releaseAll);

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
  };
  const { routes, entries, members } = live;
  for (const container of graph.containers) bindings.set(container, live);
  for (const node of graph.members) members.add(node);
  const owner = new WeakRef(live);
  for (const node of graph.members) {
    if (node === region) continue;
    const { owners, links } = node.family;
    if (owners.some(parent => !members.has(parent))) {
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
        if (!members.has(parent)) {
          const index = parent.next.indexOf(node);
          if (index >= 0) {
            const position = subscribe(parent.next, index, routes);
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
    abandoned.register(scope, entries, region);
}

export function unbindSubscriptions(region: Node): void {
  const live = bindings.get(region);
  if (!live) return;
  abandoned.unregister(region);
  bindings.delete(region);
  releaseAll(live.entries, live.routes);
}
