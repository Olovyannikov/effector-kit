import { createEvent, createStore, type Scope } from 'effector';
import type { Instance } from './instance';
import type { Selector, State } from './facade';
import { createSignalCopier, signalPaths, type SignalPaths } from './signals';
import { setSnapshotSid, type Input } from './graph';

export type Book = {
  lastId?: number;
  ids: string[];
  instances: Record<string, Saved>;
};
export type Saved = {
  state: State;
  private: State;
  children?: Record<string, Book>;
  descendants?: ChildPath[];
  relatives?: Record<number, ChildPath>;
  signals?: Partial<Record<Input['group'], Record<string, SignalPaths>>>;
};
const writers = Symbol('writers');
type Sources = Pick<Instance, 'inputs' | 'signals'>;
type Live = Saved & { [writers]?: Sources };

type ChildPath = [model: string, id: string][];

// Deleted and ignored children have no entry in the serialized tree. Track
// ownership independently without retaining the child or its parent's scope.
const descendants = new WeakMap<AbortSignal, WeakSet<AbortSignal>>();
export function trackDescendant(
  signal: AbortSignal,
  ancestors: AbortSignal[],
): AbortSignal {
  for (const owner of ancestors) {
    let children = descendants.get(owner);
    if (!children) {
      children = new WeakSet();
      descendants.set(owner, children);
    }
    children.add(signal);
  }
  return signal;
}

export function descendant(row: Saved, path: ChildPath): Saved | undefined {
  if (!path.length) return;
  for (const [model, id] of path) {
    if (!row.children || !Object.hasOwn(row.children, model)) return;
    const book = row.children[model]!;
    if (!Object.hasOwn(book.instances, id)) return;
    row = book.instances[id]!;
  }
  return row;
}

// Index one root instance lazily. All branches use the same paths even
// when the sampled signal belongs to a sibling declared later.
function treePaths(root: Live) {
  let paths: Map<AbortSignal, ChildPath> | undefined;
  function collect(parent: Live, path: ChildPath) {
    for (const [model, book] of Object.entries(parent.children ?? {})) {
      for (const id of book.ids) {
        const child: Live = book.instances[id]!;
        const signal = child?.[writers]?.signals[0];
        if (!signal) continue;
        const next: ChildPath = [...path, [model, id]];
        paths!.set(signal, next);
        collect(child, next);
      }
    }
  }
  return (signal: AbortSignal) => {
    if (!paths) {
      paths = new Map();
      collect(root, []);
    }
    return paths.get(signal);
  };
}

function encode(book: Book, tree?: ReturnType<typeof treePaths>): Book {
  const instances = Object.fromEntries(
    book.ids.map(id => {
      const row: Live = book.instances[id]!;
      if (!row?.[writers]) return [id, row];
      const value: Saved = {
        state: { ...row.state },
        private: { ...row.private },
      };
      const { inputs, signals } = row[writers];
      const pathFor = tree ?? treePaths(row);
      let indexes: Map<AbortSignal, number> | undefined;
      function ownerIndex(signal: AbortSignal) {
        if (!descendants.get(signals[signals.length - 1]!)?.has(signal)) return;
        const previous = indexes?.get(signal);
        if (previous !== undefined) return previous;
        const path = pathFor(signal);
        const list = (value.descendants ??= []);
        const index = list.length;
        if (path && !descendants.get(signals[0]!)?.has(signal)) {
          // Keep the numeric offsets stable. Older readers see a missing
          // child instead of resolving this path against the wrong branch.
          (value.relatives ??= {})[index] = path;
          list.push([]);
        } else list.push(path?.slice(signals.length - 1) ?? []);
        const offset = signals.length + index;
        (indexes ??= new Map()).set(signal, offset);
        return offset;
      }
      const samples: { group: Input['group']; key: string; raw: unknown }[] =
        [];
      for (const { group, key, codec, sampled } of inputs) {
        const raw = value[group][key];
        if (codec?.write) value[group][key] = codec.write(raw);
        else if (sampled) samples.push({ group, key, raw });
      }
      if (samples.length) {
        // An empty map distinguishes ordinary saved values from legacy
        // snapshots which inferred signal positions from the description.
        value.signals = {};
        const locations = signalPaths(
          samples.map(sample => sample.raw),
          signals,
          ownerIndex,
        );
        const copy = createSignalCopier();
        for (const [i, { group, key, raw }] of samples.entries()) {
          const paths = locations[i];
          if (paths === undefined) continue;
          (value.signals[group] ??= Object.create(null))[key] = paths;
          if (typeof paths === 'number') delete value[group][key];
          else value[group][key] = copy(raw, paths);
        }
      }
      if (row.children)
        value.children = Object.fromEntries(
          Object.entries(row.children).map(([name, child]) => [
            name,
            encode(child, pathFor),
          ]),
        );
      return [id, value];
    }),
  );
  return { ...book, instances };
}

export function record(
  scope: Scope,
  { inputs, signals }: Sources,
  children: Record<string, Book>,
): Saved {
  const row: Live = { state: {}, private: {}, [writers]: { inputs, signals } };
  for (const { group, key, read, sampled, codec } of inputs) {
    const value = read(scope);
    if (!sampled && !codec && signals.includes(value as AbortSignal)) continue;
    Object.defineProperty(row[group], key, {
      value,
      enumerable: true,
    });
  }
  if (Object.keys(children).length) row.children = children;
  return row;
}

export type Persistence = {
  load: (scope: Scope) => Book;
  commit: (book: Book) => void;
  hasChild: (path: Selector[]) => boolean;
};
export function persistence(sid: string): Persistence {
  const commit = createEvent<Book>();
  const $book = createStore<Book, any>(
    { ids: [], instances: {} },
    {
      sid,
      serialize: {
        read: raw => raw as Book,
        write: encode,
      },
    },
  ).on(commit, (_, book) => book);
  setSnapshotSid($book, sid);
  // An early direct call can precede both activation and schema discovery.
  // Inspect the current fork's saved path without starting any instance.
  function hasChild(path: Selector[]) {
    // eslint-disable-next-line effector/no-getState
    let book = $book.getState();
    for (const { model, $id } of path) {
      // eslint-disable-next-line effector/no-getState
      const id = $id.getState();
      if (id === null || !Object.hasOwn(book.instances, id)) return false;
      const children = book.instances[id]?.children;
      if (!children || !Object.hasOwn(children, model)) return false;
      book = children[model]!;
    }
    return true;
  }
  return { commit, load: scope => scope.getState($book), hasChild };
}

// A nested delete works directly on the encoded data.
// Copy only the affected path so a second fork can reuse the same input.
export function removeSaved(
  row: Saved,
  model: string,
  path: readonly { model: string; id: string }[],
  ids: readonly string[],
): Saved {
  const children = row.children;
  if (!children || !Object.hasOwn(children, model)) return row;
  const book = children[model]!;
  const instances = { ...book.instances };
  let order = book.ids;
  const [next, ...rest] = path;
  if (next) {
    const child = Object.hasOwn(instances, next.id)
      ? instances[next.id]
      : undefined;
    if (!child) return row;
    const updated = removeSaved(child, next.model, rest, ids);
    if (child === updated) return row;
    instances[next.id] = updated;
  } else {
    const remove = new Set(ids);
    order = book.ids.filter(id => !remove.has(id));
    if (order.length === book.ids.length) return row;
    for (const id of remove) delete instances[id];
  }
  return {
    ...row,
    children: { ...children, [model]: { ...book, ids: order, instances } },
  };
}
