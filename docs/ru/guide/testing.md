# Scope, тесты и SSR

## Scope

Модели работают со scope Effector. Ничего особенного не требуется: состояние
каждого экземпляра живёт в том scope, в котором он создан.

```ts
import { allSettled, fork } from 'effector';

const scope = fork();

await allSettled(counterModel.create, {
  scope,
  params: { id: 'a', data: { count: 1 } },
});

scope.getState(counterModel.$instances); // { a: { count: 1 } }
```

## Тестирование модели

Логика модели тестируется без React: создайте экземпляры, вызовите юниты
через линзы, прочитайте `$instances`.

```ts
import { allSettled, fork } from 'effector';
import { expect, test } from 'vitest';

test('clears completed todos', async () => {
  const scope = fork();

  await allSettled(todoModel.create, {
    scope,
    params: [
      { id: 'a', data: { title: 'A', completed: true } },
      { id: 'b', data: { title: 'B', completed: false } },
    ],
  });

  await allSettled(completedCleared, { scope });

  expect(Object.keys(scope.getState(todoModel.$instances))).toEqual(['b']);
});
```

Чтобы вызвать юнит одного экземпляра, обратитесь к нему через линзу:

```ts
await allSettled(todoModel.lens.ids('b').toggled.target(), { scope });
```

Эффекты подменяются как обычно:

```ts
const scope = fork({ handlers: [[submitOrderFx, async () => 'ok']] });
```

## Тестирование компонентов

Рендерите внутри `Provider`. Обновления применяются синхронно, поэтому после
события ничего ждать не нужно:

```tsx
import { fireEvent, render, screen } from '@testing-library/react';

render(
  <Provider value={fork()}>
    <TodoList />
  </Provider>,
);

fireEvent.click(screen.getByLabelText('Buy milk'));

expect(screen.getByText('1 of 2 left')).toBeTruthy();
```

## Явный старт {#explicit-start}

Долгоживущие экземпляры создавайте по событию приложения, а не по
монтированию в React:

```ts
export const appStarted = createEvent();

sample({
  clock: appStarted,
  fn: () => ({ id: 'current', data: { route: 'Amsterdam → Lisbon' } }),
  target: bookingModel.create,
});
```

```tsx
const scope = fork();

await allSettled(appStarted, { scope });

root.render(
  <Provider value={scope}>
    <App />
  </Provider>,
);
```

## SSR

- Автоматические id экземпляров берутся из `useId`, поэтому разметка сервера
  и клиента совпадает.
- `useModel` создаёт экземпляры в layout-эффекте, который не выполняется на
  сервере: серверный рендер показывает начальные данные экземпляра. Если
  состояние должно попасть в разметку, создайте нужные экземпляры до рендера
  (см. [Явный старт](#explicit-start)).
- Сторы модели не сериализуются: данные лежат в `$instances`.
