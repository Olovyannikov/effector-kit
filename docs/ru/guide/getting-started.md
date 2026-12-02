# Быстрый старт

::: warning Экспериментальный статус
API ещё меняется, а рантайм опирается на внутренности Effector. Фиксируйте
точные версии. Подробнее — в разделе [Статус и ограничения](./caveats).
:::

::: tip Какой пакет ставить
Эта страница описывает `@effector-kit/models` — исходный рантайм. Версии в
npm публикуются из
[исходного репозитория](https://github.com/movpushmov/effector-kit) и не
содержат исправлений, сделанных в этом.

Пакет, который развивается и публикуется здесь, —
[`@olovyannikov/effector-models`](./keyed-models). Начинайте с него:
`pnpm add @olovyannikov/effector-models effector`.
:::

## Установка

::: code-group

```bash [pnpm]
pnpm add @effector-kit/models effector
pnpm add @effector-kit/react effector-react react
```

```bash [npm]
npm install @effector-kit/models effector
npm install @effector-kit/react effector-react react
```

```bash [yarn]
yarn add @effector-kit/models effector
yarn add @effector-kit/react effector-react react
```

:::

Требования: `effector` 23.5 или новее (23.x), React 18 или новее.

## Опишите модель

У модели есть **контракт** — данные одного экземпляра — и функция, которая
связывает логику обычными операторами Effector.

```ts
// todo.ts
import { createEvent, sample } from 'effector';
import {
  contract,
  define,
  model,
  type TBoolean,
  type TString,
} from '@effector-kit/models';

export const todoModel = model({
  contract: contract({
    title: define.store(define.schema<TString>(), ''),
    completed: define.store(define.schema<TBoolean>(), false),
  })(),
  fn: ({ title, completed }) => {
    const toggled = createEvent();

    sample({
      clock: toggled,
      source: completed,
      fn: value => !value,
      target: completed,
    });

    return { title, completed, toggled };
  },
});
```

`fn` получает сторы, описанные в контракте, и возвращает публичное API
модели. Она выполняется один раз — при объявлении модели.

## Создавайте экземпляры

`create` и `delete` — обычные события:

```ts
import { createEvent, createStore, sample } from 'effector';

export const draftChanged = createEvent<string>();
export const draftSubmitted = createEvent();

export const $draft = createStore('');

let lastId = 0;

sample({ clock: draftChanged, target: $draft });

sample({
  clock: draftSubmitted,
  source: $draft,
  filter: draft => draft.trim().length > 0,
  fn: draft => ({
    id: `todo-${++lastId}`,
    data: { title: draft.trim(), completed: false },
  }),
  target: todoModel.create,
});
```

## Работайте сразу со многими экземплярами

[Линза](./lenses) выбирает экземпляры и даёт юниты для обращения к ним:

```ts
export const allToggled = createEvent<boolean>();
export const completedCleared = createEvent();

sample({
  clock: allToggled,
  target: todoModel.lens.completed.target(),
});

sample({
  clock: completedCleared,
  target: todoModel.lens.where(todo => todo.completed).delete(),
});
```

## Отрисуйте

`useModel(model, lens)` возвращает экземпляры, выбранные линзой. Сторы
приходят значениями, события — хендлерами `onXxx`.

```tsx
import { useUnit } from 'effector-react';
import { useModel } from '@effector-kit/react';

export function TodoList() {
  const { draft, onDraftChange, onDraftSubmit } = useUnit({
    draft: $draft,
    onDraftChange: draftChanged,
    onDraftSubmit: draftSubmitted,
  });
  const todos = useModel(todoModel, todoModel.lens);

  return (
    <>
      <form
        onSubmit={event => {
          event.preventDefault();
          onDraftSubmit();
        }}
      >
        <input
          value={draft}
          onChange={event => onDraftChange(event.target.value)}
        />
      </form>

      <ul>
        {todos.map(todo => (
          <li key={todo.id}>
            <label>
              <input
                type="checkbox"
                checked={todo.completed}
                onChange={() => todo.onToggled()}
              />
              {todo.title}
            </label>
          </li>
        ))}
      </ul>
    </>
  );
}
```

Оберните приложение в `Provider` со scope, как обычно для `effector-react`:

```tsx
import { fork } from 'effector';
import { Provider } from 'effector-react';

const scope = fork();

root.render(
  <Provider value={scope}>
    <TodoList />
  </Provider>,
);
```

## Что дальше

- [Модели и контракты](./models) — всё про `model`
- [Линзы](./lenses) — выбор экземпляров и обращение к ним
- [Child, ref, union](./composition) — композиция моделей
- [Примеры](../examples) — готовые приложения
