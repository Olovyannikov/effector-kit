# Учебник: список задач на коллекциях

Соберём список задач с подзадачами из [примеров](./examples): модели, связь,
производные данные, React. Готовое приложение —
[`apps/todo`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/todo).

<Demo app="todo" title="Список задач · @effector-tools/models" :height="560" open-label="Открыть" source-label="Исходники" />

## 1. Модели

Экземпляр — обычные иммутабельные данные. Событие экземпляра — чистый
редьюсер: он получает экземпляр и payload и возвращает следующий экземпляр.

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

## 2. Связь

Подзадача хранит id своей задачи в поле `todoId`. Объявленная связь делает
это владением: удаление задачи удаляет её подзадачи.

```ts
export const subtasks = child({
  parent: Todos,
  children: Subtasks,
  key: 'todoId',
});
```

## 3. Создание экземпляров

`add` принимает данные новой задачи и делает её id через `createId` из
конфигурации. Счётчик живёт в состоянии коллекции, поэтому id работают в любом
scope и не повторяются после удаления.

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
  // Черновик очищается на том пути, который его использовал.
  target: [Todos.add, $draft.reinit],
});
```

Черновик очищается вместе с командой, а не по `Todos.created`: этот факт
срабатывает для любой новой задачи — и для той, что пришла с сервера, пока
пользователь печатал. Факты — для реакций на что угодно, что изменило
коллекцию; такая реакция есть в шаге 7.

Поля, которые не передали, берутся из `defaults`. Если id приходит снаружи —
с сервера, из маршрута, — используйте `create` с `{ id, data }`.

## 4. Производные данные и массовые действия

«Все задачи», «выполненные», «активные» — выборки с собственным смыслом.
[Линза](./lenses) даёт такой выборке имя один раз и отдаёт её сторы и
события.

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

// Записать `completed` каждой задаче.
sample({ clock: allToggled, target: all.field('completed').set });

// Удалить то, что линза выбирает в момент записи.
sample({ clock: completedCleared, target: completed.delete });
```

Удаление выполненных задач удаляет и их подзадачи: это связь из шага 2.

## 5. React

Список рисует id. Каждый элемент подписан на свой экземпляр, поэтому
переключение одной задачи перерисовывает один компонент.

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
  // Один хук на одну задачу: состояние, события и нужное из дочерних.
  // `done` — агрегат: перерисовка только при смене числа.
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

Состояние можно и засеять напрямую — `seed` коллекции собирает начальное
состояние из словаря экземпляров:

```ts
const scope = fork({
  values: [
    Todos.seed({ a: { title: 'A', completed: true } }),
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

- [`apps/notes`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/notes)
  — этот сценарий в виде приложения: печатайте, пока заметка сохраняется

- [Коллекции](./collections) — полный справочник: `upsert`, `rename`,
  `missed`, `ref` и `union`
- [`apps/food`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/food)
  и
  [`apps/booking`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/booking)
  — `upsert`, `ref` и `union` в приложениях
