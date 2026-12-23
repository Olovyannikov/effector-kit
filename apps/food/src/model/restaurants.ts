import { child, model, normalize, type StateOf } from '@effector-tools/models';
import { dequal } from 'dequal/lite';
import { combine, createEvent, sample } from 'effector';
import { loadRestaurantsFx } from '../api';
import type { Additive, Restaurant } from '../types';
import { $restaurantName } from './route';

export const Restaurants = model(
  { name: '', description: '', category: [] as string[] },
  {},
  { name: 'restaurants' },
);

export const Dishes = model(
  {
    restaurant: '',
    name: '',
    description: '',
    price: 0,
    additives: [] as Additive[],
  },
  {},
  { name: 'dishes' },
);

export type DishState = StateOf<typeof Dishes>;

export const dishes = child({
  parent: Restaurants,
  children: Dishes,
  field: 'restaurant',
});

const noDishes: string[] = [];
export const $menuIds = combine(
  dishes.$idsByParent,
  $restaurantName,
  (ids, name) => (Object.hasOwn(ids, name) ? ids[name]! : noDishes),
);

// Escape each segment so 'A/B' + 'C' and 'A' + 'B/C' stay distinct.
const segment = (name: string) =>
  name.replaceAll('~', '~0').replaceAll('/', '~1');
export const dishId = (restaurant: string, dish: string): string =>
  `${segment(restaurant)}/${segment(dish)}`;

const menu = normalize(Restaurants, {
  id: (restaurant: Restaurant) => restaurant.name,
  nested: {
    dishes: {
      relation: dishes,
      id: (dish, { parentId }) => dishId(parentId, dish.name),
    },
  },
});

export const appStarted = createEvent();
sample({ clock: appStarted, target: loadRestaurantsFx });

// A fresh JSON response allocates new arrays. Reuse unchanged categories and
// additives so the shallow comparison in menu.set can keep the whole row.
function reuse<T>(previous: T[] | undefined, next: T[]): T[] {
  return previous && dequal(previous, next) ? previous : next;
}

sample({
  clock: loadRestaurantsFx.doneData,
  source: {
    restaurants: Restaurants.instances.$state,
    menuItems: Dishes.instances.$state,
  },
  fn: ({ restaurants, menuItems }, response) =>
    response.map(({ name, description, category, dishes }) => ({
      name,
      description,
      category: reuse(restaurants[name]?.category, category),
      dishes: dishes.map(dish => ({
        name: dish.name,
        description: dish.description,
        price: dish.price,
        additives: reuse(
          menuItems[dishId(name, dish.name)]?.additives,
          dish.additives,
        ),
      })),
    })),
  target: menu.set,
});
