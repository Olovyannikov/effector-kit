import { createEvent, createStore, sample } from 'effector';
import type { RestaurantRoute, Route } from '../types';

export const restaurantsOpened = createEvent();
export const restaurantOpened = createEvent<string>();
export const menuOpened = createEvent();
export const dishOpened = createEvent<string>();
export const orderOpened = createEvent();

export const $route = createStore<Route>({ name: 'restaurants' });

export const $restaurantName = $route.map(route =>
  route.name === 'restaurants' ? '' : route.restaurant,
);
export const $dishName = $route.map(route =>
  route.name === 'dish' ? route.dish : '',
);

const isRestaurantRoute = (route: Route): route is RestaurantRoute =>
  route.name !== 'restaurants';

sample({
  clock: restaurantsOpened,
  fn: (): Route => ({ name: 'restaurants' }),
  target: $route,
});

sample({
  clock: restaurantOpened,
  fn: (restaurant): Route => ({ name: 'menu', restaurant }),
  target: $route,
});

// The pages inside a restaurant keep the restaurant of the current route.
sample({
  clock: menuOpened,
  source: $route,
  filter: isRestaurantRoute,
  fn: ({ restaurant }): Route => ({ name: 'menu', restaurant }),
  target: $route,
});

sample({
  clock: dishOpened,
  source: $route,
  filter: isRestaurantRoute,
  fn: ({ restaurant }, dish): Route => ({ name: 'dish', restaurant, dish }),
  target: $route,
});

sample({
  clock: orderOpened,
  source: $route,
  filter: isRestaurantRoute,
  fn: ({ restaurant }): Route => ({ name: 'order', restaurant }),
  target: $route,
});
