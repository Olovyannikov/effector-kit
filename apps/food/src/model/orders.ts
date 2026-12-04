import { child, model } from '@effector-tools/models';
import { combine, createEvent, sample } from 'effector';
import { submitOrderFx } from '../api';
import type { AdditiveOrder } from '../types';
import {
  calculateAdditiveOrderPrice,
  calculateDishOrderPrice,
  getOrderedPerItemType,
} from './calculateUtils';
import { Dishes, dishId } from './restaurants';
import { $restaurantName, restaurantOpened, restaurantsOpened } from './route';

// One order per restaurant: the id of the order is the name of the restaurant.
export const Orders = model({
  name: 'orders',
  defaults: { restaurant: '' },
});

// A dish in an order: the id is the same as the id of the dish in the menu.
export const DishOrders = model({
  name: 'dish-orders',
  defaults: { restaurant: '', dish: '', additives: [] as AdditiveOrder[] },
});

export const dishOrders = child({
  parent: Orders,
  model: DishOrders,
  key: 'restaurant',
});

export const orderSubmitted = createEvent();

export const $submitInProgress = submitOrderFx.pending;

// The order appears with the first visit and lives while the user browses
// other restaurants.
sample({
  clock: restaurantOpened,
  fn: restaurant => ({ id: restaurant, data: { restaurant } }),
  target: Orders.upsert,
});

export interface OrderedAdditive {
  additive: string;
  choice: string;
  amount: number;
  /** The additive can be taken several times, so the amount is worth showing. */
  showAmount: boolean;
  totalPrice: number;
}

export interface OrderedDish {
  id: string;
  dish: string;
  totalPrice: number;
  additives: OrderedAdditive[];
}

// An order stores only what was chosen. Prices live in the menu, so the rows
// of an order are a join of two models — computed here, in one place.
export const $orderedDishes = combine(
  dishOrders.$idsByParent,
  DishOrders.$instances,
  Dishes.$instances,
  (idsByOrder, orders, menu) => {
    const byRestaurant: Record<string, OrderedDish[]> = {};

    for (const [restaurant, ids] of Object.entries(idsByOrder)) {
      byRestaurant[restaurant] = ids.flatMap(id => {
        const order = orders[id]!;
        const dish = Object.hasOwn(menu, dishId(restaurant, order.dish))
          ? menu[dishId(restaurant, order.dish)]!
          : undefined;

        // The dish is gone from the menu: it cannot be ordered any more.
        if (dish === undefined) {
          return [];
        }

        return [
          {
            id,
            dish: order.dish,
            totalPrice: calculateDishOrderPrice(dish, order),
            additives: order.additives.map(additive => ({
              ...additive,
              showAmount: getOrderedPerItemType(dish, additive) === 'many',
              totalPrice: calculateAdditiveOrderPrice(dish, additive),
            })),
          },
        ];
      });
    }

    return byRestaurant;
  },
);

export const $orderTotals = $orderedDishes.map(byRestaurant =>
  Object.fromEntries(
    Object.entries(byRestaurant).map(([restaurant, rows]) => [
      restaurant,
      rows.reduce((sum, row) => sum + row.totalPrice, 0),
    ]),
  ),
);

sample({
  clock: orderSubmitted,
  source: { restaurant: $restaurantName, inProgress: $submitInProgress },
  filter: ({ inProgress }) => !inProgress,
  fn: ({ restaurant }) => restaurant,
  target: submitOrderFx,
});

// A placed order is deleted together with its dishes.
sample({ clock: submitOrderFx.doneData, target: Orders.delete });
sample({ clock: submitOrderFx.doneData, target: restaurantsOpened });
