import { combine, type Store } from 'effector';

type Snapshot = { ids: string[] };
type Index = { tokens: Map<string, symbol>; addresses: Map<symbol, string> };
const lifetimes = new WeakMap<Snapshot, Index>();

// An index can be shared across edits and forks. Only changes to
// membership or addresses require a copy. Restore starts with a new snapshot.
function index(
  snapshot: Snapshot,
  previous?: Index,
  rename?: { from: string; to: string },
) {
  const known = lifetimes.get(snapshot);
  if (known) return known;
  const tokens = new Map<string, symbol>(),
    addresses = new Map<symbol, string>();
  for (const id of snapshot.ids) {
    const key = rename?.to === id ? rename.from : id;
    const token = previous?.tokens.get(key) ?? Symbol();
    tokens.set(id, token);
    addresses.set(token, id);
  }
  const current = { tokens, addresses };
  lifetimes.set(snapshot, current);
  return current;
}
export function inherit(
  previous: Snapshot,
  next: Snapshot,
  rename?: { from: string; to: string },
): void {
  const active = lifetimes.get(previous);
  if (!active || previous === next) return;
  if (previous.ids === next.ids) lifetimes.set(next, active);
  else index(next, active, rename);
}

type Lookup = (kind?: string) => Index | undefined;
// The visible snapshot stays available for deletion events. Revoke command
// routing for the entire cascade before the first synchronous abort listener.
export function expire(snapshot: Snapshot, id: string): void {
  const active = lifetimes.get(snapshot);
  const token = active?.tokens.get(id);
  if (active && token) active.addresses.delete(token);
}

export function tokenFor(
  lookup: Lookup,
  id: string | null,
  kind?: string,
): symbol | null {
  return id === null ? null : (lookup(kind)?.tokens.get(id) ?? null);
}
const identities: WeakMap<Store<unknown>, Store<Lookup>> = new WeakMap();
type Project = <T>(fn: () => T) => T;
export function track(
  $state: Store<unknown>,
  $snapshot: Store<Snapshot>,
  project: Project,
): void {
  identities.set(
    $state,
    project(() => $snapshot.map(value => () => index(value))),
  );
}
export function trackMembers(
  $state: Store<unknown>,
  members: Record<string, Store<unknown>>,
  project: Project,
): void {
  const keys = Object.keys(members);
  const positions = new Map(keys.map((key, i) => [key, i]));
  const stores = keys.map(key => identities.get(members[key]!)!);
  identities.set(
    $state,
    project(() =>
      combine(stores, values => kind => {
        const position = kind === undefined ? undefined : positions.get(kind);
        return position === undefined ? undefined : values[position]!();
      }),
    ),
  );
}

// The store is created in the model region, before any render.
export function lifetimeStore($state: Store<unknown>): Store<Lookup> {
  return identities.get($state)!;
}
