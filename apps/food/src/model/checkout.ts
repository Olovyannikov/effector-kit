import { createEffect, createEvent, createStore, sample } from 'effector';
import { orderOpened, Orders } from './order';

export type Route =
  | { name: 'restaurants' }
  | { name: 'menu'; restaurant: string }
  | { name: 'done'; restaurant: string };

export const restaurantOpened = createEvent<string>();
export const restaurantsOpened = createEvent();
export const orderSubmitted = createEvent<string>();

export const submitOrderFx = createEffect(async (restaurant: string) => {
  // A stand-in for a real request.
  await new Promise(resolve => setTimeout(resolve, 600));

  return restaurant;
});

export const $route = createStore<Route>({ name: 'restaurants' });
export const $submitting = submitOrderFx.pending;

sample({ clock: restaurantOpened, target: orderOpened });

sample({
  clock: restaurantOpened,
  fn: (restaurant): Route => ({ name: 'menu', restaurant }),
  target: $route,
});

sample({
  clock: restaurantsOpened,
  fn: (): Route => ({ name: 'restaurants' }),
  target: $route,
});

sample({
  clock: orderSubmitted,
  source: $submitting,
  filter: submitting => !submitting,
  fn: (_, restaurant) => restaurant,
  target: submitOrderFx,
});

// The order lives while the user browses other restaurants and is deleted,
// together with its lines, only when it is placed.
sample({ clock: submitOrderFx.doneData, target: Orders.delete });

sample({
  clock: submitOrderFx.doneData,
  fn: (restaurant): Route => ({ name: 'done', restaurant }),
  target: $route,
});
