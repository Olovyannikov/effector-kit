import { type Schema } from './schema';
import { validRoot } from './validate';
import type { EventCallable, Scope } from 'effector';
import {
  branch,
  empty,
  type facade,
  type Layout,
  type Message,
  type Packet,
  type Snapshot,
} from './facade';
import { inherit } from './lifetime';
import { isClosing } from '../effector/graph';
import { read, type Instance, type Notice, type Preparation } from './instance';
import { record, type Book, type Saved, type Persistence } from './snapshot';
import type { Context, Shape } from './types';

// A definition is shared by forks. An environment holds the instances of
// one definition in one fork. Children share the root's queues.
type Job = () => void;
export type Slot = Instance & {
  children: Map<string, Environment>;
  owned: Environment[];
  phase: 'constructed' | 'started' | 'active' | 'closing';
  temporary: boolean;
  pending: Map<Layout, Schema>;
  preparing?: Preparation;
};
export type Owner = {
  env: Environment;
  slot: Slot;
  key: string | undefined;
  name: string | undefined;
};
export type Environment = {
  definition: Definition;
  scope: Scope | undefined;
  owner: Owner | undefined;
  layouts: Layout[];
  persistent: boolean;
  jobs: Job[];
  notices: Job[];
  slots: Map<string, Slot>;
  cold: Map<string, Saved>;
  order: string[];
  snapshot: Snapshot;
  nextId: number;
  lastId: number;
};
export type Definition = {
  nested: boolean;
  describe: (ctx: Context<unknown>) => Shape;
  view: ReturnType<typeof facade>;
  shape: Layout;
  notify: EventCallable<Notice>;
  name: string | undefined;
  ignore: boolean;
  createId: ((index: number) => string) | undefined;
  storage: Persistence | undefined;
  forks: WeakMap<Scope, Environment>;
  global?: Environment;
};

export function attachScope(
  definition: Definition,
  scope: Scope | undefined,
  owner?: Owner,
  book?: Book,
): Environment {
  const parent = owner?.env;
  const layouts = [definition.shape];
  if (owner?.key)
    for (const shape of owner.env.layouts)
      layouts.push(branch(shape, owner.key));
  if (book !== undefined && !validRoot(book))
    throw TypeError('Invalid root snapshot');
  const order = book ? [...book.ids] : [];
  const env: Environment = {
    definition,
    scope,
    owner,
    layouts,
    persistent: parent
      ? !!(
          parent.persistent &&
          owner?.name &&
          !definition.ignore &&
          !owner.slot.temporary
        )
      : !!definition.storage,
    jobs: parent?.jobs ?? [],
    notices: parent?.notices ?? [],
    order,
    cold: new Map(order.map(id => [id, book!.instances[id]!])),
    slots: new Map(),
    snapshot: empty,
    nextId: 0,
    lastId: book?.lastId ?? 0,
  };
  if (scope) definition.forks.set(scope, env);
  else definition.global = env;
  return env;
}

export function ownerClosing({ owner }: Environment): boolean {
  return !!owner && isClosing(owner.slot.controller.signal);
}

export function active(
  definition: Definition,
  scope: Scope | undefined,
): Environment | undefined {
  const current = scope ? definition.forks.get(scope) : definition.global;
  // Only the owning instance can attach a child, even if a caller kept
  // the local interface and uses it from another fork.
  if (current || definition.nested) return current;
  return attachScope(
    definition,
    scope,
    undefined,
    scope && definition.storage?.load(scope),
  );
}

// Nested Effector launches can deliver siblings before the caller returns.
// Append work to the running loop to preserve the original event order.
export function enqueue(queue: Job[], job: Job): void {
  if (queue.push(job) > 1) return;
  try {
    for (const next of queue) next();
  } finally {
    queue.length = 0;
  }
}
// A private store can change without changing the public snapshot. Invalidate
// the owning branch explicitly, including private children of a public row.
const savedRows = new WeakMap<Slot, Saved>();
const savedBooks = new WeakMap<Environment, Book>();
function invalidate(env: Environment, slot?: Slot) {
  if (slot) savedRows.delete(slot);
  savedBooks.delete(env);
  if (env.owner) invalidate(env.owner.env, env.owner.slot);
}
function bookFor(env: Environment): Book {
  const prior = savedBooks.get(env);
  if (prior) return prior;
  const ids = env.order.filter(id => !env.slots.get(id)?.temporary);
  const instances = Object.fromEntries(
    ids.map(id => {
      const slot = env.slots.get(id);
      if (slot?.phase !== 'active') return [id, env.cold.get(id)!];
      const cached = savedRows.get(slot);
      if (cached) return [id, cached];
      const children = Object.fromEntries(
        slot.owned
          .filter(child => child.persistent)
          .map(child => [child.owner!.name!, bookFor(child)]),
      );
      const next = record(env.scope!, slot, children);
      savedRows.set(slot, next);
      return [id, next];
    }),
  );
  const book = env.lastId
    ? { ids, instances, lastId: env.lastId }
    : { ids, instances };
  savedBooks.set(env, book);
  return book;
}
export function save(env: Environment): void {
  if (!env.persistent || !env.scope) return;
  invalidate(env);
  if (env.owner) {
    if (env.owner.slot.phase === 'active') save(env.owner.env);
  } else env.definition.storage!.commit(bookFor(env));
}

export function subtree(slot: Slot): Record<string, Snapshot> {
  return Object.fromEntries(
    [...slot.children].map(([key, child]) => [key, child.snapshot]),
  );
}
export function publish(
  env: Environment,
  next: Snapshot,
  persist: boolean = true,
): void {
  if (persist) invalidate(env);
  inherit(env.snapshot, next);
  env.snapshot = next;
  env.definition.view.commit(next);
  const owner = env.owner;
  if (owner?.key && owner.slot.phase === 'active') {
    refresh(owner.env, owner.slot, persist && env.persistent);
  } else if (persist) save(env);
}

// A child commit can also change stores derived by its parent. Read both
// projections at the same boundary, whichever notification arrives first.
function refresh(env: Environment, slot: Slot, persist: boolean) {
  const { id } = slot;
  if (persist) invalidate(env, slot);
  const { state, children } = env.snapshot;
  const row = read(slot, env.scope, state[id]);
  const changed = [...slot.children].some(
    ([key, child]) => children[id]?.[key] !== child.snapshot,
  );
  if (state[id] === row && !changed) return;
  publish(
    env,
    {
      ids: env.snapshot.ids,
      state: state[id] === row ? state : { ...state, [id]: row },
      children: changed ? { ...children, [id]: subtree(slot) } : children,
    },
    persist && !slot.temporary,
  );
}

function deliver(env: Environment, packet: Packet) {
  env.definition.view.deliver(packet);
  const parent = env.owner;
  if (!parent?.key) return;
  const next = {
    path: [{ model: parent.key, id: parent.slot.id }, ...packet.path],
    message: packet.message,
  };
  if (parent.slot.buffer) parent.slot.buffer.push(next);
  else deliver(parent.env, next);
}
export function emit(env: Environment, message: Message): void {
  deliver(env, { path: [], message });
}
export function flush(env: Environment, slot: Slot): void {
  const pending = slot.buffer!;
  slot.buffer = null;
  for (const packet of pending) deliver(env, packet);
}

export function report(
  env: Environment,
  { id, token, key, value }: Notice,
): void {
  const slot = env.slots.get(id);
  if (!slot || slot.token !== token) return;
  if (key === null) {
    if (slot.phase === 'active' && !slot.temporary) {
      invalidate(env, slot);
      save(env);
    }
    return;
  }
  const kind = slot.schema.get(key);
  const output: Message = {
    type: 'output',
    key,
    value: { id, payload: value },
  };
  if (kind === 'output' && slot.buffer) {
    slot.buffer.push({ path: [], message: output });
    return;
  }
  if (slot.phase !== 'active') return;
  refresh(env, slot, true);
  if (kind === 'output') emit(env, output);
}
