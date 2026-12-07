import { createEffect } from 'effector';

import type { PlacedOrder, Reservation, Restaurant } from '../types';
import { restaurants } from './mocks';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// A stand-in for the backend: the list of restaurants with their menus comes
// as one nested document, the way a real API would return it.
// The mocks are local, so the answer is immediate, as in the reference app:
// the first frame already has the restaurants.
export const loadRestaurantsFx = createEffect(
  async (): Promise<Restaurant[]> => restaurants,
);

// To see the rollback by hand, open the app with `?fail=reserve`: the kitchen
// has run out of this dish, and an order with it fails at the first step.
const outOfStock = new Set(
  typeof location !== 'undefined' &&
    new URLSearchParams(location.search).get('fail') === 'reserve'
    ? ['Утиная грудка']
    : [],
);

export const reserveFx = createEffect(async ({ dish }: Reservation) => {
  await wait(300 + Math.random() * 500);

  if (outOfStock.has(dish)) {
    throw new Error(`Нет в наличии: ${dish}`);
  }
});

export const releaseFx = createEffect<Reservation, void>(async () => {
  await wait(300);
});

// The stand-in for the server keeps its counter in the module, as a server
// keeps it in its database. Application state never lives like this: it
// belongs to stores, so that every scope has its own.
let payments = 0;

/** Holds the money on the card; returns the id of the payment. */
export const authorizeFx = createEffect<number, string>(async () => {
  await wait(500);

  return `payment-${(payments += 1)}`;
});

/** Takes the money that was held. */
export const captureFx = createEffect<string, void>(async () => {
  await wait(500);
});

/** Lets the held money go. */
export const voidFx = createEffect<string, void>(async () => {
  await wait(300);
});

/** Returns the money that was taken. */
export const refundFx = createEffect<string, void>(async () => {
  await wait(300);
});

export const confirmOrderFx = createEffect(
  async (order: PlacedOrder): Promise<PlacedOrder> => {
    await wait(400);

    return order;
  },
);
