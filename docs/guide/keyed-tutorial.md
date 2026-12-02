# Tutorial: a todo list on keyed models

We will build the todo list with subtasks from the
[examples](../examples): models, a relation, derived data, React. The
finished application is
[`apps/todo-next`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/todo-next).

<Demo app="todo-next" title="Todo list · @olovyannikov/effector-models" :height="560" />

## 1. Models

An instance is plain immutable data. An instance event is a pure reducer:
it receives the instance and a payload and returns the next instance.

```ts
// model/todos.ts
import { child, model } from '@olovyannikov/effector-models';

export interface Todo {
  title: string;
  completed: boolean;
}

export interface Subtask {
  todoId: string;
  title: string;
  completed: boolean;
}

export const Todos = model({
  name: 'todos',
  defaults: { title: '', completed: false } as Todo,
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
    completedSet: (todo, completed: boolean) =>
      todo.completed === completed ? todo : { ...todo, completed },
  },
});

export const Subtasks = model({
  name: 'subtasks',
  defaults: { todoId: '', title: '', completed: false } as Subtask,
  events: {
    toggled: subtask => ({ ...subtask, completed: !subtask.completed }),
  },
});
```

`completedSet` returns the same object when nothing changes: the store is
not updated and nobody rerenders.

## 2. A relation

A subtask stores the id of its todo in `todoId`. Declaring the relation makes
it an ownership: deleting a todo deletes its subtasks.

```ts
export const subtasks = child({
  parent: Todos,
  model: Subtasks,
  key: 'todoId',
});
```

## 3. Creating instances

`create` is an ordinary event. Ids come from a counter store, so the logic
stays pure and works in any scope.

```ts
// model/list.ts
import { createEvent, createStore, sample } from 'effector';

export const draftChanged = createEvent<string>();
export const draftSubmitted = createEvent();

export const $draft = createStore('');
const $lastTodoId = createStore(0);

sample({ clock: draftChanged, target: $draft });

sample({
  clock: draftSubmitted,
  source: { draft: $draft, lastId: $lastTodoId },
  filter: ({ draft }) => draft.trim().length > 0,
  fn: ({ draft, lastId }) => ({
    id: `todo-${lastId + 1}`,
    data: { title: draft.trim() },
  }),
  target: Todos.create,
});

sample({
  clock: Todos.create,
  source: $lastTodoId,
  fn: lastId => lastId + 1,
  target: $lastTodoId,
});

sample({ clock: Todos.create, target: $draft.reinit });
```

Fields that are not passed in `data` are taken from `defaults`.

## 4. Derived data and bulk actions

`$instances` is an ordinary store, so filters and counters are plain `map`
and `combine`. An instance event accepts one id or a list.

```ts
export type Filter = 'all' | 'active' | 'completed';

export const filterChanged = createEvent<Filter>();
export const allToggled = createEvent<boolean>();
export const completedCleared = createEvent();

export const $filter = createStore<Filter>('all');

export const $visibleIds = combine(Todos.$instances, $filter, (todos, filter) =>
  Object.entries(todos)
    .filter(
      ([, todo]) =>
        filter === 'all' || (filter === 'completed') === todo.completed,
    )
    .map(([id]) => id),
);

sample({ clock: filterChanged, target: $filter });

sample({
  clock: allToggled,
  source: Todos.$ids,
  fn: (ids, completed) => ({ id: ids, payload: completed }),
  target: Todos.events.completedSet,
});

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

Deleting the completed todos also deletes their subtasks: that is the
relation from step 2.

## 5. React

The list renders ids. Every item subscribes to its own instance, so toggling
one todo rerenders one component.

```tsx
import { useUnit } from 'effector-react';
import { childrenOf, useModel } from '@olovyannikov/effector-models/react';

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
  const { state: todo, events, subtaskIds, done } = useModel(Todos, id, {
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

State can also be seeded directly, like any store — `modelState` from
`@olovyannikov/effector-models` builds it from a dictionary of instances:

```ts
const scope = fork({
  values: [
    [Todos.$state, modelState({ a: { title: 'A', completed: true } })],
  ],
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

- [`apps/notes-next`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/notes-next)
  — this flow as an application: type while the note is being saved

- [Keyed models](./keyed-models) — the full reference: `upsert`, `rename`,
  `missed`, `ref` and `union`
- [`apps/food-next`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/food-next)
  and
  [`apps/tickets-next`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/tickets-next)
  — `upsert`, `ref` and `union` in applications
