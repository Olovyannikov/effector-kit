# Recipes

Short answers to "how do I…" for `@effector-tools/models`. Every recipe is
covered by a
[test](https://github.com/Olovyannikov/effector-kit/blob/main/packages/effector-models/__tests__/recipes.test.ts)
with the same code.

The examples use the same [collection](./collections).

```ts
import { collection } from '@effector-tools/models';

interface TodoDto {
  id: string;
  title: string;
  completed: boolean;
}

export const Todos = collection({
  name: 'todos',
  defaults: { title: '', completed: false },
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
  },
});

// A server item → a parameter of `create`, `upsert` and `set`.
const toItems = (list: TodoDto[]) =>
  list.map(({ id, ...data }) => ({ id, data }));
```

## Load a list from a server

Put the response into [`set`](./api#collection). It compares the list with what
is in the collection: missing instances are deleted, new ones are created, the
rest are replaced.

```ts
const loadTodosFx = createEffect<void, TodoDto[]>(/* ... */);

sample({ clock: loadTodosFx.doneData, fn: toItems, target: Todos.set });
```

The same request can be repeated as often as needed:

- an instance whose values did not change keeps its reference, so its
  component does not rerender
- only what is really gone is reported in `deleted`, so
  [`ref`](./collections#ref) keeps the references to the instances that
  stayed and [`child`](./collections#child) keeps their children

To add a page to what is already loaded, use `upsert` instead: it does not
delete anything.

### With Farfetched

A [Farfetched](https://ff.effector.dev) query reports the result in
`finished.success`:

```ts
import { createQuery } from '@farfetched/core';

const todosQuery = createQuery({
  handler: async (): Promise<TodoDto[]> => {
    const response = await fetch('/api/todos');

    return response.json();
  },
});

sample({
  clock: todosQuery.finished.success,
  fn: ({ result }) => toItems(result),
  target: Todos.set,
});
```

Keep the list in the collection and read it from there. `todosQuery.$data` holds
the same response, but writes through the collection do not reach it.

### With effector-refetch

[effector-refetch](https://olovyannikov.github.io/effector-refetch/) wraps
your own effect; the result comes in `finished.done`. `invalidate` repeats
the query after a mutation, and `set` turns the fresh response into the
minimal change of the collection:

```ts
import { createMutation, createQuery, invalidate } from 'effector-refetch';

const todosQuery = createQuery({ effect: fetchTodosFx, cache: true });
const addTodo = createMutation({ effect: addTodoFx });

sample({
  clock: todosQuery.finished.done,
  fn: ({ result }) => toItems(result),
  target: Todos.set,
});

// After a successful mutation the list is loaded again.
invalidate({ on: addTodo, refetch: todosQuery });
```

After `addTodo.mutate('Buy milk')` the collection gets one `created` fact with
the new id; the todos that were already there keep their references.

### A nested answer

A backend often returns children inside their parents: restaurants with
their menus, todos with subtasks. `normalize` describes once how such a
document maps to collections, and gives `set` and `upsert` for the whole of it:

```ts
import { child, collection, normalize } from '@effector-tools/models';

const dishes = child({ parent: Restaurants, children: Dishes, key: 'restaurant' });

const menu = normalize(Restaurants, {
  id: (restaurant: RestaurantDto) => restaurant.name,
  nested: {
    dishes: {
      relation: dishes,
      id: (dish, { parentId }) => `${parentId}/${dish.name}`,
    },
  },
});

sample({ clock: loadRestaurantsFx.doneData, target: menu.set });
```

The field of the relation is filled by itself, and both collections are written
by one event. For a tree, the level of children is `recursive: true`. See
the [API reference](./api#normalize).

## React to new instances

`created` is a fact: it fires for `create`, `upsert`, `set` and the first
write with `autoCreate`, and carries only the ids that did not exist before.
Subscribe to it instead of the commands:

```ts
const loadMessagesFx = createEffect((chatIds: string[]) => {
  /* ... */
});

sample({ clock: Chats.created, target: loadMessagesFx });
```

When a list is loaded again with `set`, the effect gets only the chats that
appeared.

## Save a change and roll it back on failure

`applied` reports every write of an instance event together with the
instances before and after. That is enough to send the change to a server
and to return the old values if the request fails:

```ts
type Change = { id: string; prev: Todo; next: Todo };

const saveTodosFx = createEffect<Change[], void>(/* ... */);

sample({
  clock: Todos.applied,
  filter: ({ action }) => action === 'toggled',
  fn: ({ changes }) => changes,
  target: saveTodosFx,
});

// The request failed: put the previous values back.
sample({
  clock: saveTodosFx.fail,
  fn: ({ params }) => params.map(({ id, prev }) => ({ id, data: prev })),
  target: Todos.upsert,
});
```

The interface changes at once and does not wait for the server. `upsert`
reports no `applied`, so the rollback does not start a new request.

The rollback restores the whole instance as it was before the write. If the
user changed it again while the request was in flight, that change is lost
too — for fields edited often, send and restore single fields.

A change that spans several models is shown in
[Several models in one action](./transactions).

## Create before the server answers

An instance is created under a temporary id and moved to the id of the
server when it comes — with `rename` and an [alias](./collections#aliases):

```ts
// The note appears at once, under a temporary id.
sample({
  clock: draftRequested,
  fn: id => ({ id, data: { title: 'New note' } }),
  target: Notes.create,
});
sample({ clock: draftRequested, fn: draftId => ({ draftId }), target: saveNoteFx });

// The server answered: the instance moves to its id in one step, with
// everything typed meanwhile.
sample({
  clock: saveNoteFx.doneData,
  fn: ({ draftId, id }) => ({ from: draftId, to: id }),
  target: Notes.rename,
});

// The old id keeps working: whatever still holds it reads the same note.
sample({
  clock: Notes.renamed,
  fn: ({ from, to }) => ({ alias: from, id: to }),
  target: Notes.alias,
});
```

`renamed` is a fact: it does not fire if the draft was deleted before the
answer came, so nothing is brought back.

## Keep a collection between sessions {#keep-a-model-between-sessions}

The whole collection is one store with a sid, `$state`, so
[effector-storage](https://github.com/yumauri/effector-storage) saves it
like any other:

```ts
import { persist } from 'effector-storage/local';

persist({ source: Todos.$state, target: Todos.restore, key: 'todos' });
```

Instances, their order and aliases are restored together. Two things to
keep in mind:

- restoring writes the state as a whole, not through commands, so no facts
  are reported: `created` does not fire for the restored instances
- relations are not checked at this moment — save and restore the related
  collections together, or load the dependent one again

## Reorder with drag and drop

`move` puts an instance before or after another one — the two ids a
drag-and-drop library gives you:

```ts
const todoDropped = createEvent<{ id: string; overId: string }>();

sample({
  clock: todoDropped,
  fn: ({ id, overId }) => ({ id, before: overId }),
  target: Todos.move,
});
```

For an order that is computed and not chosen by hand, sort a lens instead:
`lens(Todos).sortBy(compare)`. The collection stays as it is.

## Filter by a store

A lens takes a store as a source, so a list filtered in the interface is one
declaration:

```ts
const visible = lens(Todos).where(
  $filter,
  (todo, filter) =>
    filter === 'all' || todo.completed === (filter === 'completed'),
);

visible.$ids; // for the list
visible.$count; // for the counter
sample({ clock: visibleCleared, target: visible.delete });
```

More in the [lenses tutorial](./lenses#a-predicate-with-a-source).
