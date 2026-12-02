# Учебник: список задач на моделях с ключами

Соберём список задач с подзадачами из [примеров](../examples): модели, связь,
производные данные, React. Готовое приложение —
[`apps/todo-next`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/todo-next).

<Demo app="todo-next" title="Список задач · @olovyannikov/effector-models" :height="560" open-label="Открыть" source-label="Исходники" />

## 1. Модели

Экземпляр — обычные иммутабельные данные. Событие экземпляра — чистый
редьюсер: он получает экземпляр и payload и возвращает следующий экземпляр.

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

`completedSet` возвращает тот же объект, когда менять нечего: стор не
обновляется и никто не перерисовывается.

## 2. Связь

Подзадача хранит id своей задачи в поле `todoId`. Объявленная связь делает
это владением: удаление задачи удаляет её подзадачи.

```ts
export const subtasks = child({
  parent: Todos,
  model: Subtasks,
  key: 'todoId',
});
```

## 3. Создание экземпляров

`create` — обычное событие. Id берутся из стора-счётчика, поэтому логика
остаётся чистой и работает в любом scope.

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

Поля, не переданные в `data`, берутся из `defaults`.

## 4. Производные данные и массовые действия

`$instances` — обычный стор, поэтому фильтры и счётчики — это простые `map` и
`combine`. Событие экземпляра принимает один id или список.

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

Удаление выполненных задач удаляет и их подзадачи: это связь из шага 2.

## 5. React

Список рисует id. Каждый элемент подписан на свой экземпляр, поэтому
переключение одной задачи перерисовывает один компонент.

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
  // Один хук на одну задачу: состояние, события и нужное из дочерних.
  // `done` — агрегат: перерисовка только при смене числа.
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

## 6. Тесты

Модель тестируется без React: запускайте события в scope и читайте сторы.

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

Состояние можно и засеять напрямую, как любой стор, — `modelState` из
`@olovyannikov/effector-models` собирает его из словаря экземпляров:

```ts
const scope = fork({
  values: [
    [Todos.$state, modelState({ a: { title: 'A', completed: true } })],
  ],
});
```

## 7. Id с сервера

До сих пор id создавались в браузере. Если id назначает сервер, задача
создаётся сразу под временным id и переносится, когда приходит ответ:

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

`renamed` — факт: он срабатывает, только если экземпляр действительно
перенесён, а не когда черновик удалили до ответа. Благодаря алиасу компонент
или запрос, у которых остался временный id, продолжают читать и писать ту же
задачу: `useInstance(Todos, draftId)` и
`Todos.events.toggled({ id: draftId })` работают как раньше.

## Что дальше

- [`apps/notes-next`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/notes-next)
  — этот сценарий в виде приложения: печатайте, пока заметка сохраняется

- [Модели с ключами](./keyed-models) — полный справочник: `upsert`, `rename`,
  `missed`, `ref` и `union`
- [`apps/food-next`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/food-next)
  и
  [`apps/tickets-next`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/tickets-next)
  — `upsert`, `ref` и `union` в приложениях
