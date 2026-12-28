import { createEvent, createStore, type Scope } from 'effector';
import type { State } from './facade';
import { isInstanceSignal } from './signals';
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
};
const writers = Symbol('writers');
type Live = Saved & { [writers]?: Input[] };

function encode(book: Book): Book {
  const instances = Object.fromEntries(
    book.ids.map(id => {
      const row: Live = book.instances[id]!;
      if (!row?.[writers]) return [id, row];
      const value: Saved = {
        state: { ...row.state },
        private: { ...row.private },
      };
      for (const { group, key, codec } of row[writers]) {
        if (codec?.write) value[group][key] = codec.write(value[group][key]);
      }
      if (row.children)
        value.children = Object.fromEntries(
          Object.entries(row.children).map(([name, child]) => [
            name,
            encode(child),
          ]),
        );
      return [id, value];
    }),
  );
  return { ...book, instances };
}

export function record(
  scope: Scope,
  inputs: Input[],
  children: Record<string, Book>,
): Saved {
  const row: Live = { state: {}, private: {}, [writers]: inputs };
  for (const { group, key, read, codec } of inputs) {
    const value = read(scope);
    // A sampled signal can turn into an explicit null before serialization.
    if (!codec && isInstanceSignal(value)) continue;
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
  return { commit, load: scope => scope.getState($book) };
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
