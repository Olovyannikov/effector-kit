import { createEffect } from 'effector';
import type { Restaurant } from '../types';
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

export const submitOrderFx = createEffect(async (restaurant: string) => {
  await wait(2000);

  return restaurant;
});
