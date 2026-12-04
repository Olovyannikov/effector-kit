import { createEffect } from 'effector';
import type { Order, Restaurant } from '../types';
import { restaurants } from './mocks';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// A stand-in for the backend: the list of restaurants with their menus comes
// as one nested document, the way a real API would return it.
export const loadRestaurantsFx = createEffect(
  async (): Promise<Restaurant[]> => {
    await wait(400);

    return restaurants;
  },
);

export interface SubmitOrder {
  order: Order;
  /** Aborted when the order is cancelled: the request stops waiting. */
  signal: AbortSignal;
}

// What a `fetch` with a signal does: an aborted request rejects.
const waitFor = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const aborted = () => {
      clearTimeout(timer);
      reject(new Error('The request was aborted'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', aborted);
      resolve();
    }, ms);

    if (signal.aborted) {
      aborted();
    } else {
      signal.addEventListener('abort', aborted, { once: true });
    }
  });

export const submitOrderFx = createEffect(
  async ({ order, signal }: SubmitOrder): Promise<Order> => {
    await waitFor(2000, signal);

    return order;
  },
);
