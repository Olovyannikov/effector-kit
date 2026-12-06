import {
  child,
  collection,
  lens,
  normalize,
  type StateOf,
} from '@effector-tools/models';
import { createEvent, createStore, sample } from 'effector';
import { loadRestaurantsFx } from '../api';
import type { Additive, Restaurant } from '../types';

// The backend returns restaurants with their menus nested inside. In the
// application they are two models: a restaurant and a dish that belongs to it.
export const Restaurants = collection({
  name: 'restaurants',
  defaults: { name: '', description: '', category: [] as string[] },
});

export const Dishes = collection({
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
  children: Dishes,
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

// The answer is one nested document. `normalize` describes how it maps to
// the models and puts both of them in with one event; the field of the
// relation (`restaurant`) is filled by itself. A repeated load keeps what
// did not change and deletes only what is really gone.
const menu = normalize(Restaurants, {
  id: (restaurant: Restaurant) => restaurant.name,
  nested: {
    dishes: {
      relation: dishes,
      id: (dish, { parentId }) => dishId(parentId, dish.name),
    },
  },
});

sample({ clock: loadRestaurantsFx.doneData, target: menu.set });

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
