import { allSettled, createEffect, createEvent, fork, sample } from 'effector';
import { expect, test } from 'vitest';

import { model, modelState, task } from '../lib';

// Пример из руководства (docs/guide/keyed-models.md, «Задачи»): код тот же, что на странице.

interface Review {
  author: string;
  text: string;
}

test('чтение отменяется сигналом, когда ответ больше не нужен', async () => {
  const Restaurants = model({
    name: 'task-docs-restaurants',
    defaults: { name: '', reviews: [] as Review[] },
  });
  const restaurantOpened = createEvent<string>();
  const restaurantClosed = createEvent<string>();

  const loadReviewsFx = createEffect(
    ({ restaurant, signal }: { restaurant: string; signal: AbortSignal }) =>
      fetch(`/api/restaurants/${restaurant}/reviews`, { signal }).then(
        (response): Promise<Review[]> => response.json(),
      ),
  );

  const reviews = task(Restaurants, {
    effect: loadReviewsFx,
    map: ({ id, signal }) => ({ restaurant: id, signal }),
  });

  sample({
    clock: restaurantOpened,
    fn: id => ({ id }),
    target: reviews.start,
  });
  // The user left: nobody needs the answer any more.
  sample({ clock: restaurantClosed, target: reviews.abort });
  sample({
    clock: reviews.done,
    fn: ({ id, result }) => ({ id, data: { reviews: result } }),
    target: Restaurants.update,
  });

  const calls: { signal: AbortSignal; resolve: (list: Review[]) => void }[] =
    [];
  const scope = fork({
    values: [
      [
        Restaurants.$state,
        modelState({ bella: { name: 'Bella', reviews: [] } }),
      ],
    ],
    handlers: [
      [
        loadReviewsFx,
        ({ signal }: { signal: AbortSignal }) =>
          new Promise<Review[]>((resolve, reject) => {
            calls.push({ signal, resolve });
            signal.addEventListener('abort', () =>
              reject(new Error('aborted')),
            );
          }),
      ],
    ],
  });
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));

  void allSettled(restaurantOpened, { scope, params: 'bella' });
  await tick();
  expect(scope.getState(reviews.$pending)).toEqual({ bella: true });

  await allSettled(restaurantClosed, { scope, params: 'bella' });
  expect(calls[0]!.signal.aborted).toBe(true);
  expect(scope.getState(reviews.$pending)).toEqual({});
  expect(scope.getState(Restaurants.$instances)['bella']?.reviews).toEqual([]);

  // Opened again: a new request, its answer is written to the instance.
  void allSettled(restaurantOpened, { scope, params: 'bella' });
  await tick();
  calls[1]!.resolve([{ author: 'Ann', text: 'Great' }]);
  await allSettled(scope);

  expect(scope.getState(Restaurants.$instances)['bella']?.reviews).toEqual([
    { author: 'Ann', text: 'Great' },
  ]);
});

// Пример из руководства («Когда подходит»): логика фабрики, записанная для коллекции.
test('эффекты экземпляров через задачи: параллельно и независимо', async () => {
  const submit = createEvent<string>();
  const reset = createEvent<string>();
  const finish: Record<string, () => void> = {};
  const submitFx = createEffect(
    (id: string) => new Promise<void>(resolve => (finish[id] = resolve)),
  );
  const unsubmitFx = createEffect((_id: string) => {});

  const Items = model({
    name: 'task-docs-items',
    defaults: { submitted: false },
  });

  const submitting = task(Items, { effect: submitFx, map: ({ id }) => id });
  const unsubmitting = task(Items, { effect: unsubmitFx, map: ({ id }) => id });

  sample({ clock: submit, fn: id => ({ id }), target: submitting.start });
  sample({ clock: reset, fn: id => ({ id }), target: unsubmitting.start });
  sample({
    clock: submitting.done,
    fn: ({ id }) => ({ id, data: { submitted: true } }),
    target: Items.update,
  });
  sample({
    clock: unsubmitting.done,
    fn: ({ id }) => ({ id, data: { submitted: false } }),
    target: Items.update,
  });

  const scope = fork({
    values: [
      [
        Items.$state,
        modelState({ a: { submitted: false }, b: { submitted: false } }),
      ],
    ],
  });
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  const submitted = () =>
    Object.fromEntries(
      Object.entries(scope.getState(Items.$instances)).map(([id, item]) => [
        id,
        item.submitted,
      ]),
    );

  void allSettled(submit, { scope, params: 'a' });
  void allSettled(submit, { scope, params: 'b' });
  await tick();
  expect(scope.getState(submitting.$pending)).toEqual({ a: true, b: true });

  // Второй экземпляр завершился раньше первого — они не ждут друг друга.
  finish['b']!();
  await tick();
  expect(submitted()).toEqual({ a: false, b: true });
  expect(scope.getState(submitting.$pending)).toEqual({ a: true });

  finish['a']!();
  await allSettled(scope);
  await allSettled(reset, { scope, params: 'b' });
  expect(submitted()).toEqual({ a: true, b: false });
});
