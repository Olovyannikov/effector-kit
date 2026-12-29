import { useModel } from '../lib/react';
import { createEvent, createStore, sample, type Store } from 'effector';
import {
  child,
  computed,
  normalize,
  model,
  ref,
  union,
  type UnionRef,
  type StateOf,
} from '../lib';

const Todos = model(
  { title: '', done: false },
  {
    toggle: todo => ({ ...todo, done: !todo.done }),
    rename: (todo, title: string) => ({ ...todo, title }),
  },
);
const Editable = Todos.api({
  mark: (todo, done: boolean) => ({ ...todo, done }),
});
const item = Editable.instances.at(createStore<string | null>('x'));
const _state: Store<{ title: string; done: boolean } | null> =
  item.instance.$state;
item.toggle();
item.rename('draft');
item.mark(true);
Todos.toggle({ id: ['x', 'y'] });
Todos.rename({ id: 'a', payload: 'new' });
Editable.instances.create({ id: 'a', payload: { title: 'hi' } });
sample({ clock: createEvent<string>(), target: item.rename });
model({ state: 'draft', reducers: 0, kind: '' });
model(() => ({ api: createEvent() })).api({ id: 'x' });
// @ts-expect-error a function cannot fall through to the data overload
model(() => ({ broken: 42 }));
// @ts-expect-error a functional model does not have the extension method
model(() => ({})).api({});
// @ts-expect-error no commands on the parent from an extension
Todos.mark({ id: 'a', payload: true });
// @ts-expect-error payload required
Todos.rename({ id: 'a' });
// @ts-expect-error no payload expected
Todos.toggle({ id: 'a', payload: 1 });
// @ts-expect-error no payload expected
item.toggle(123);
// @ts-expect-error wrong bound payload
item.mark('bad');
// @ts-expect-error state field collision
Todos.api({ done: t => t });
// @ts-expect-error inherited command collision
Editable.api({ rename: t => t });
// @ts-expect-error root reducer collision
model({ a: 1 }, { a: t => t });
// @ts-expect-error reserved field
model({ api: 0 });
// @ts-expect-error reserved command
model({ a: 1 }, { instance: t => t });
// @ts-expect-error state object required
model([]);
// @ts-expect-error the second argument is always reducers for data
model({ title: '' }, { name: 'todos' });
// @ts-expect-error cannot change field type
Todos.api({ bad: t => ({ ...t, done: 'no' }) });
// @ts-expect-error invalid creation payload
Todos.instances.create({ id: 'x', payload: { done: 'yes' } });

const _todo: StateOf<typeof Editable> = { title: '', done: false };
// @ts-expect-error instance state is required in full
const _missing: StateOf<typeof Todos> = { title: '' };
const Plain = model({ value: 0 });
const One = Plain.api({ set: (_, value: number) => ({ value }) });
const Two = Plain.api({ clear: () => ({ value: 0 }) });
// @ts-expect-error a sibling command is absent from the binding
One.instances.at('a').clear();
// @ts-expect-error a sibling command is absent from the interface
Two.set({ id: 'a', payload: 1 });

const matching = Editable.instances
  .filter(
    createStore(''),
    (row, query, id) => row.title.includes(query) || query === id,
  )
  .sortBy(
    { reverse: createStore(false) },
    (a, b, { reverse }) => a.title.localeCompare(b.title) * (reverse ? -1 : 1),
  );
matching.update({ done: true });
matching.update(row => ({ ...row, title: 'done' }));
matching.delete();
child({ parent: Plain, children: Editable, field: 'title' });
// @ts-expect-error a child field must contain a parent id
child({ parent: Plain, children: Editable, field: 'done' });
// @ts-expect-error object models use field
child({ parent: Plain, children: Editable, key: 'title' });
// @ts-expect-error selections have no legacy events
matching.events.toggle();
// @ts-expect-error wrong patch type
matching.update({ done: 'true' });
Editable.instances.filter(createStore(0), (row, query) => {
  // @ts-expect-error the source is numeric
  return row.title.includes(query);
});

const children = child({ parent: Plain, children: Editable, field: 'title' });
const normal = normalize(Plain, { nested: { children } });
normal.set([{ id: 'a', value: 1, children: [{ id: 'b', done: true }] }]);
// @ts-expect-error a shorthand root requires a string id
normal.set([{ value: 1 }]);
// @ts-expect-error a shorthand child also requires an id
normal.set([{ id: 'a', children: [{ done: true }] }]);
// @ts-expect-error child data must match the related model
normal.set([{ id: 'a', children: [{ id: 'b', done: 1 }] }]);
// @ts-expect-error the root state is inferred from the model
normal.upsert({ id: 'a', value: 'x' });
const _lengths: Store<Record<string, number>> = computed(
  Editable,
  row => row.title.length,
);
// @ts-expect-error unknown instance field
computed(Editable, row => row.unknownField);

const Mixed = union({ task: Editable, counter: One });
type MixedRef = UnionRef<typeof Mixed.models>;
const Links = model({
  selected: null as MixedRef | null,
  items: [] as MixedRef[],
  count: 0,
  key: '',
});
const refs = ref({ from: Links, to: Mixed, field: 'selected' });
refs.$idsByTarget.map(ids => ids.task);
ref({ from: Links, to: Mixed, field: 'items' });
// @ts-expect-error union references include the kind
ref({ from: Links, to: Mixed, field: 'key' });
// @ts-expect-error scalar references must accept null
ref({ from: Links, to: Editable, field: 'key' });
// @ts-expect-error a union is addressed by kind and id
Mixed.instances.delete('x');
// @ts-expect-error unknown kind
Mixed.instances.delete({ kind: 'other', id: 'x' });
// @ts-expect-error no legacy aliases
void Mixed.$aliases;
function useSelected(ref: MixedRef | null) {
  const row = useModel(Mixed, ref);
  if (row?.kind === 'task') {
    row.mark(true);
    row.instance.update({ title: 'Title' });
    // @ts-expect-error counter commands cannot be sent to a task
    row.set(1);
  } else if (row) {
    row.set(1);
    // @ts-expect-error no task fields on the counter
    void row.done;
  }
  // @ts-expect-error unknown kind
  useModel(Mixed, { kind: 'other', id: 'x' });
}
void useSelected;

const TypedInputs = model(
  { value: 0 },
  {
    accept: (s, value: unknown) => (typeof value === 'number' ? { value } : s),
    maybe: (s, value: number | undefined) =>
      value === undefined ? s : { value },
  },
);
TypedInputs.accept({ id: 'a', payload: 123 });
TypedInputs.maybe({ id: 'a' });
TypedInputs.instances.at('a').accept('anything');
// @ts-expect-error reset requires an address
TypedInputs.instances.reset();
TypedInputs.instances.restore({ ids: [], instances: {} });
// @ts-expect-error a reducer has at most one payload
model({ n: 1 }, { add: (row, a: number, b: number) => ({ n: row.n + a + b }) });
