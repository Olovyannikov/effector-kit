import { createEvent, createStore, type Scope } from 'effector';
import type { Instance } from './instance';
import type { State } from './facade';

import { validRoot, validSaved } from './validate';
import type { Failure } from './types';
import { setSnapshotSid } from '../effector/graph';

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
type Sources = Pick<Instance, 'inputs' | 'signals'>;
const codecs = new WeakMap<Saved, Sources['inputs']>();
const encoded = new WeakMap<Saved, Saved>();
function encode(book: Book): Book {
  const instances = Object.fromEntries(
    book.ids.map(id => {
      const row = book.instances[id]!;
      const inputs = codecs.get(row);
      if (!inputs) return [id, row];
      const known = encoded.get(row);
      if (known) return [id, known];
      const value: Saved = {
        state: { ...row.state },
        private: { ...row.private },
      };
      for (const { group, key, codec } of inputs) {
        if (codec?.write) value[group][key] = codec.write(row[group][key]);
      }
      if (row.children)
        value.children = Object.fromEntries(
          Object.entries(row.children).map(([name, child]) => [
            name,
            encode(child),
          ]),
        );
      encoded.set(row, value);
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
  const row: Saved = { state: {}, private: {} };
  for (const { group, key, read, codec } of inputs) {
    const value = read(scope);
    if (!codec && signals.includes(value as AbortSignal)) continue;
    Object.defineProperty(row[group], key, { value, enumerable: true });
  }
  if (Object.keys(children).length) row.children = children;
  codecs.set(row, inputs);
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
): { row: Saved } | Omit<Failure, 'id'> {
  if (!validSaved(row))
    return { error: new TypeError('Invalid instance snapshot'), path: [] };
  const children = row.children;
  if (!children || !Object.hasOwn(children, model)) return { row };
  const book = children[model]!;
  if (!validRoot(book))
    return {
      error: new TypeError('Invalid child snapshot: ' + model),
      path: [],
    };
  const instances = { ...book.instances };
  let order = book.ids;
  const [next, ...rest] = path;
  if (next) {
    if (!Object.hasOwn(instances, next.id)) return { row };
    const child = instances[next.id]!;
    const updated = removeSaved(child, next.model, rest, ids);
    if ('error' in updated)
      return { ...updated, path: [{ model, id: next.id }, ...updated.path] };
    if (child === updated.row) return { row };
    instances[next.id] = updated.row;
  } else {
    const remove = new Set(ids);
    for (const id of remove) {
      if (Object.hasOwn(instances, id) && !validSaved(instances[id]))
        return {
          error: new TypeError('Invalid instance snapshot'),
          path: [{ model, id }],
        };
    }
    order = book.ids.filter(id => !remove.has(id));
    if (order.length === book.ids.length) return { row };
    for (const id of remove) delete instances[id];
  }
  return {
    row: {
      ...row,
      children: { ...children, [model]: { ...book, ids: order, instances } },
    },
  };
}
