# Tutorial: a todo list on collections

We will build the todo list with subtasks from the
[examples](./examples): models, a relation, derived data, React. The
finished application is
[`apps/todo`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/todo).

<Demo app="todo" title="Todo list · @effector-tools/models" :height="560" />

## 1. Models

An instance is plain immutable data. An instance event is a pure reducer:
it receives the instance and a payload and returns the next instance.

```ts
// model/todos.ts
import { child, collection } from '@effector-tools/models';

export interface Todo {
  title: string;
  completed: boolean;
}

export interface Subtask {
  todoId: string;
  title: string;
  completed: boolean;
}

export const Todos = collection({
  name: 'todos',
  defaults: { title: '', completed: false } as Todo,
  createId: index => `todo-${index}`,
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
  },
});

export const Subtasks = collection({
  name: 'subtasks',
  defaults: { todoId: '', title: '', completed: false } as Subtask,
  events: {
    toggled: subtask => ({ ...subtask, completed: !subtask.completed }),
  },
});
```

## 2. A relation

A subtask stores the id of its todo in `todoId`. Declaring the relation makes
it an ownership: deleting a todo deletes its subtasks.

```ts
export const subtasks = child({
  parent: Todos,
  children: Subtasks,
  key: 'todoId',
});
```

## 3. Creating instances

`add` takes the data of a new todo and makes its id with `createId` from the
config. The counter lives in the state of the collection, so ids work in any
scope and do not repeat after a delete.

```ts
// model/list.ts
import { createEvent, createStore, sample } from 'effector';

export const draftChanged = createEvent<string>();
export const draftSubmitted = createEvent();

export const $draft = createStore('');

sample({ clock: draftChanged, target: $draft });

sample({
  clock: draftSubmitted,
  source: $draft,
  filter: draft => draft.trim().length > 0,
  fn: draft => ({ title: draft.trim() }),
  // The draft is cleared on the path that used it.
  target: [Todos.add, $draft.reinit],
});
```

The draft is cleared together with the command, not on `Todos.created`: that
fact fires for every new todo — also one that came from a server while the
user was typing. Facts are for reactions to whatever changed the collection;
step 7 has one.

Fields that are not passed are taken from `defaults`. When the id comes from
outside — a server, a route — use `create` with `{ id, data }`.

## 4. Derived data and bulk actions

"All todos", "completed", "active" are selections with a meaning of their
own. A [lens](./lenses) names such a selection once and gives its stores and
events.

```ts
import { collection, lens } from '@effector-tools/models';

export type Filter = 'all' | 'active' | 'completed';

export const filterChanged = createEvent<Filter>();
export const allToggled = createEvent<boolean>();
export const completedCleared = createEvent();

export const $filter = createStore<Filter>('all');

const all = lens(Todos);
const completed = all.where(todo => todo.completed);
const active = all.where(todo => !todo.completed);

export const $visibleIds = combine(
  {
    filter: $filter,
    all: all.$ids,
    active: active.$ids,
    completed: completed.$ids,
  },
  ({ filter, ...ids }) => ids[filter],
);

sample({ clock: filterChanged, target: $filter });

// Set `completed` on every todo.
sample({ clock: allToggled, target: all.field('completed').set });

// Delete what the lens selects at the moment of the write.
sample({ clock: completedCleared, target: completed.delete });
```

Deleting the completed todos also deletes their subtasks: that is the
relation from step 2.

## 5. React

The list renders ids. Every item subscribes to its own instance, so toggling
one todo rerenders one component.

```tsx
import { useUnit } from 'effector-react';
import { childrenOf, useCollection } from '@effector-tools/models/react';

export function TodoList() {
  const visibleIds = useUnit($visibleIds);

  return (
    <ul>
      {visibleIds.map(id => (
        <TodoItem key={id} id={id} />
      ))}
    </ul>
  );
}

function TodoItem({ id }: { id: string }) {
  // One hook for one todo: its state, events and what is needed from the children.
  // `done` is an aggregate: it rerenders only when the number changes.
  const { state: todo, events, subtaskIds, done } = useCollection(Todos, id, {
    subtaskIds: subtasks,
    done: childrenOf(subtasks, countCompleted),
  });

  if (!todo) return null;

  return (
    <li>
      <label>
        <input
          type="checkbox"
          checked={todo.completed}
          onChange={() => events.toggled()}
        />
        {todo.title}
      </label>
      {subtaskIds.length > 0 && (
        <span>
          {done}/{subtaskIds.length}
        </span>
      )}
    </li>
  );
}

function countCompleted(children: Subtask[]): number {
  return children.filter(subtask => subtask.completed).length;
}
```

## 6. Tests

The model is tested without React: fire events in a scope, read stores.

```ts
import { allSettled, fork } from 'effector';
import { expect, test } from 'vitest';

test('subtasks are deleted with their todo', async () => {
  const scope = fork();

  await allSettled(Todos.create, { scope, params: { id: 'a' } });
  await allSettled(Subtasks.create, {
    scope,
    params: { id: 'a1', data: { todoId: 'a', title: 'First' } },
  });

  await allSettled(Todos.delete, { scope, params: 'a' });

  expect(scope.getState(Subtasks.$instances)).toEqual({});
});
```

State can also be seeded directly — `seed` of a collection builds an
initial state from a dictionary of instances:

```ts
const scope = fork({
  values: [Todos.seed({ a: { title: 'A', completed: true } })],
});
```

## 7. Server ids

So far ids are made in the browser. When the server assigns its own id, the
todo is created at once under a draft id and moved when the answer comes:

```ts
export const saveTodoFx = createEffect(
  async (params: { draftId: string; title: string }) => {
    const { id } = await api.createTodo(params.title);

    return { draftId: params.draftId, id };
  },
);

// The todo moves to the server id in one step, subtasks follow it.
sample({
  clock: saveTodoFx.doneData,
  fn: ({ draftId, id }) => ({ from: draftId, to: id }),
  target: Todos.rename,
});

// The draft id stays as an alias.
sample({
  clock: Todos.renamed,
  fn: ({ from, to }) => ({ alias: from, id: to }),
  target: Todos.alias,
});
```

`renamed` is a fact: it fires only when the instance was really moved — not
when the draft was deleted before the answer. With the alias, a component or
a request that still holds the draft id keeps reading and writing the same
todo: `useInstance(Todos, draftId)` and
`Todos.events.toggled({ id: draftId })` work as before.

## What next

- [`apps/notes`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/notes)
  — this flow as an application: type while the note is being saved

- [Collections](./collections) — the full reference: `upsert`, `rename`,
  `missed`, `ref` and `union`
- [`apps/food`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/food)
  and
  [`apps/booking`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/booking)
  — `upsert`, `ref` and `union` in applications
