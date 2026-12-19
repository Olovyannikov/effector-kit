# Tutorial: lenses

A lens is a way to say **which** instances you mean without listing them.
"All completed todos", "the first urgent one", "the `completed` field of
every todo" — each of these is a lens. This page shows what lenses give and
when they are worth using.

The examples use this collection.

```ts
import { collection } from '@effector-tools/models';

export const Todos = collection({
  name: 'todos',
  defaults: { title: '', completed: false, priority: 0 },
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
  },
});
```

## The problem a lens solves

Deleting the completed todos without a lens takes a `sample` that reads the
store, picks the ids and passes them on:

```ts
sample({
  clock: completedCleared,
  source: Todos.$instances,
  fn: todos =>
    Object.entries(todos)
      .filter(([, todo]) => todo.completed)
      .map(([id]) => id),
  target: Todos.delete,
});
```

The intent — "delete the completed" — is hidden inside a loop. And the same
filter will be written again for the counter in the footer, and again for the
"completed" tab.

With a lens the selection gets a name and is described once:

```ts
import { collection, lens } from '@effector-tools/models';

const completed = lens(Todos).where(todo => todo.completed);

sample({ clock: completedCleared, target: completed.delete });
```

`completed` is not a store and not a list. It is a **description**: "the
todos for which `completed` is true". Everything else is taken from it.

## Reading through a lens

A lens gives stores with what is selected right now:

```ts
const all = lens(Todos);
const completed = all.where(todo => todo.completed);
const active = all.where(todo => !todo.completed);

completed.$ids; // Store<string[]>
completed.$items; // Store<Todo[]>
completed.$count; // Store<number>

export const $counters = combine({
  total: all.$count,
  completed: completed.$count,
  active: active.$count,
});
```

They are derived from the state of the collection, so they need no sid and survive
hydration. A store updates only when its selection really changes: a write to
a todo outside the selection does not touch `completed.$ids`.

## Writing through a lens

A lens gives events that act on the selection:

```ts
completed.delete; // EventCallable<void>
completed.update; // EventCallable<Partial<Todo> | ((todo: Todo) => Todo)>
completed.events.toggled; // an instance event for every selected todo

// Raise the priority of everything that is not done yet.
sample({
  clock: deadlineApproached,
  fn: () => (todo: Todo) => ({ ...todo, priority: todo.priority + 1 }),
  target: active.update,
});
```

The selection is computed **at the moment of the write**, from the current
state. That is why an event of a lens goes into `target` as it is — no
`source`, no list of ids, and nothing is stale.

## A lens on a field

So far a lens chose instances. `field` narrows further, to one field of each
of them — this is the lens in the original sense of the word: a way to read a
part of a whole and to write it back.

```ts
const done = lens(Todos).field('completed');

done.$values; // Store<boolean[]>
done.set; // EventCallable<boolean>
done.over; // EventCallable<(value: boolean) => boolean>

// "Mark all as completed": the checkbox passes true or false.
sample({ clock: allToggled, target: done.set });

// Invert every todo.
sample({ clock: allInverted, fn: () => (value: boolean) => !value, target: done.over });
```

`set` writes a value, `over` applies a function to the current one. The pair
obeys the laws of lenses: what you `set` is what `$values` shows, and setting
what is already there changes nothing — the state stays the same object.

## Composition

Lenses are narrowed step by step, and every step is a lens again:

```ts
const urgent = lens(Todos)
  .where(todo => !todo.completed)
  .where(todo => todo.priority >= 3);

const nextUp = urgent.first(); // the first urgent todo
const pinned = lens(Todos).only(['inbox', 'today']); // by ids
const urgentTitles = urgent.field('title'); // a field of the selection

nextUp.$items; // Store<Todo[]> with zero or one item
```

The order matters, as in any pipeline: `where(...).first()` is "the first of
those that match", `first().where(...)` is "the first one, if it matches".

| Step | What it selects |
| --- | --- |
| `lens(Todos)` | all instances, in the order of the collection |
| `.where(predicate)` | those for which the predicate is true |
| `.where(source, predicate)` | the same, the predicate also sees the stores of the source |
| `.only(ids)` | those with the given ids |
| `.sortBy(compare)` | the same instances in the order of the comparator |
| `.first()` / `.last()` | the first or the last of the selected |
| `.field(key)` | one field of every selected instance |

## A predicate with a source

A predicate sees its own collection. To filter by something else — a filter from
the interface, the instances of another collection — pass a store as a source.
Its value comes as the second argument:

```ts
const $filter = createStore<'all' | 'active' | 'completed'>('all');

const visible = lens(Todos).where(
  $filter,
  (todo, filter) =>
    filter === 'all' || todo.completed === (filter === 'completed'),
);

visible.$ids; // follows both the collection and the filter
```

A source can be an object of stores, as in `combine`. This is how a lens
looks into another collection — here, the todos whose subtasks are all done:

```ts
const finished = lens(Todos).where(
  { byTodo: subtasks.$idsByParent, items: Subtasks.$instances },
  (_, { byTodo, items }, id) => {
    const own = byTodo[id] ?? [];

    return own.length > 0 && own.every(subtask => items[subtask]?.completed);
  },
);
```

`sortBy` takes a source in the same way — for an order chosen in the
interface: `sortBy($descending, (a, b, descending) => ...)`.

Writing works as before: `visible.delete` deletes what is visible at the
moment of the write. One difference comes from the nature of Effector: a
reducer cannot read another store, so such a lens reads its sources the way
a `sample` with `source` does. If the same event of the lens is called
several times in one tick, it is applied once, with the last payload. Lenses
without a source do not have this limit.

## Several writes in a row

Every event of a lens is a reducer of the collection, like its own commands. Writes
launched from one `sample` are applied one after another, and each sees the
result of the previous:

```ts
// One sample, writes in a row: each sees the result of the previous.
sample({
  clock: dayFinished,
  target: [
    active.field('priority').over.prepend(() => (value: number) => value + 1),
    completed.delete.prepend(() => {}),
  ],
});
```

Effector delivers calls by the number of steps to the store, so give every
target of one `sample` the same shape — here both go through `prepend`.

## In React

The stores and events of a lens are ordinary units:

```tsx
import { useUnit } from 'effector-react';

function Footer() {
  const { left, onClear } = useUnit({
    left: active.$count,
    onClear: completed.delete,
  });

  return (
    <footer>
      {left} left <button onClick={() => onClear()}>Clear completed</button>
    </footer>
  );
}
```

For a list of items render `$ids` and let every item subscribe to its own
instance with [`useCollection`](./collections#react) — a lens says which items to
show, not how to render one.

## Tests

```ts
test('clears completed todos', async () => {
  const scope = fork();

  await allSettled(Todos.create, {
    scope,
    params: [{ id: 'a', data: { completed: true } }, { id: 'b' }],
  });
  await allSettled(completed.delete, { scope });

  expect(scope.getState(Todos.$ids)).toEqual(['b']);
  expect(scope.getState(completed.$count)).toBe(0);
});
```

## When to use a lens, and when not

A lens is worth it when a selection **has a meaning of its own**: it has a
name in the product ("completed", "overdue", "selected"), it is read in
several places, or something is done with it as a whole.

It is not needed when you already hold the id. `Todos.update({ id, data })`
and `useCollection(Todos, id)` are shorter and say exactly what happens. A lens
with `only([id])` is a longer way to write the same.

Three limits to keep in mind:

- **A lens is declared at module level**, like any unit: its stores and
  events are created on first access.
- **A lens selects instances of one collection.** A predicate can look into
  other stores through a [source](#a-predicate-with-a-source), but
  "subtasks of completed todos" is a lens over the subtasks, not over the
  todos.
- **`where` runs over the selection on every write to the collection.** For
  hundreds of instances this is unnoticeable; for tens of thousands, prefer
  an index you maintain yourself.

## Where the idea comes from

Lenses come from functional programming, where they solve the same problem
for nested immutable data: how to name a part of a whole so that it can be
both read and replaced. A lens on one part, a prism on a part that may be
absent, a traversal over many parts — all of them are called optics.

`lens(Todos)` is a traversal over the instances, `where` filters it, `first`
narrows it to at most one, `field` composes it with a lens on a field. The
theory, the laws and the story of how lenses looked in the first version of
this library are in [How it works](./design#lenses).

## What next

- [Collections](./collections#lenses) — the reference of `lens`
- [`apps/todo`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/todo) — a todo list where the filters, the counters, "mark
  all" and "clear completed" are lenses
