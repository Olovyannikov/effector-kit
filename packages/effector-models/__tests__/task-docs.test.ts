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
