import { child, lens, model, type StateOf } from '@effector-tools/models';
import { createEvent, createStore, sample } from 'effector';
import { loadRestaurantsFx } from '../api';
import type { Additive } from '../types';

// The backend returns restaurants with their menus nested inside. In the
// application they are two models: a restaurant and a dish that belongs to it.
export const Restaurants = model({
  name: 'restaurants',
  defaults: { name: '', description: '', category: [] as string[] },
});

export const Dishes = model({
  name: 'dishes',
  defaults: {
    restaurant: '',
    name: '',
    description: '',
    price: 0,
    additives: [] as Additive[],
  },
});

export type DishState = StateOf<typeof Dishes>;

export const dishes = child({
  parent: Restaurants,
  model: Dishes,
  key: 'restaurant',
});

// A dish name is unique only inside its restaurant.
export const dishId = (restaurant: string, dish: string): string =>
  `${restaurant}/${dish}`;

export const appStarted = createEvent();
export const categorySelected = createEvent<string | null>();

export const $loading = loadRestaurantsFx.pending;
export const $category = createStore<string | null>(null);

sample({ clock: appStarted, target: loadRestaurantsFx });

// `set` turns a fresh answer into the minimal change: a repeated load keeps
// the instances that did not change and deletes only what is really gone.
sample({
  clock: loadRestaurantsFx.doneData,
  fn: list =>
    list.map(({ name, description, category }) => ({
      id: name,
      data: { name, description, category },
    })),
  target: Restaurants.set,
});

sample({
  clock: loadRestaurantsFx.doneData,
  fn: list =>
    list.flatMap(({ name: restaurant, dishes: menu }) =>
      menu.map(dish => ({
        id: dishId(restaurant, dish.name),
        data: { restaurant, ...dish },
      })),
    ),
  target: Dishes.set,
});

sample({ clock: categorySelected, target: $category });

/** Every category the loaded restaurants have, in the order they appear. */
export const $categories = lens(Restaurants)
  .field('category')
  .$values.map(lists => [...new Set(lists.flat())]);

// A lens with a source: the selection follows both the model and the filter.
export const visibleRestaurants = lens(Restaurants).where(
  $category,
  (restaurant, category) =>
    category === null || restaurant.category.includes(category),
);
