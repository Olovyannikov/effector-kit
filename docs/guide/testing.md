# Scope, tests and SSR

## Scope

Models work with Effector scopes. Nothing special is required: state of
every instance lives in the scope it was created in.

```ts
import { allSettled, fork } from 'effector';

const scope = fork();

await allSettled(counterModel.create, {
  scope,
  params: { id: 'a', data: { count: 1 } },
});

scope.getState(counterModel.$instances); // { a: { count: 1 } }
```

## Testing a model

Model logic is tested without React: create instances, call units through
lenses, read `$instances`.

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

To call a unit of one instance, target it with a lens:

```ts
await allSettled(todoModel.lens.ids('b').toggled.target(), { scope });
```

Effects are replaced as usual:

```ts
const scope = fork({ handlers: [[submitOrderFx, async () => 'ok']] });
```

## Testing components

Render inside a `Provider`. Updates are applied synchronously, so no waiting
is needed after an event:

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

## Explicit start {#explicit-start}

Create long-living instances from an application event instead of a React
mount:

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

- Automatic instance ids come from React `useId`, so server and client
  markup match.
- `useModel` creates instances in a layout effect, which does not run on the
  server: a server render shows the initial data of the instance. Create the
  instances you need before rendering (see [Explicit start](#explicit-start))
  if their state must be in the markup.
- Stores of a model are not serialized: `$instances` holds the data.
