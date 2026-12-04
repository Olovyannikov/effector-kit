import { child, computed, model, task } from '@effector-tools/models';
import { createEvent, sample } from 'effector';
import { submitOrderFx } from '../api';
import type { AdditiveOrder, DishOrder } from '../types';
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

// An order stores only what was chosen; prices live in the menu. A row of an
// order is a value computed for every ordered dish from both models.
export const orderedDishes = computed(
  DishOrders,
  Dishes.$instances,
  (order, menu, id): OrderedDish | null => {
    const key = dishId(order.restaurant, order.dish);
    const dish = Object.hasOwn(menu, key) ? menu[key]! : undefined;

    // The dish is gone from the menu: it cannot be ordered any more.
    if (dish === undefined) {
      return null;
    }

    return {
      id,
      dish: order.dish,
      totalPrice: calculateDishOrderPrice(dish, order),
      additives: order.additives.map(additive => ({
        ...additive,
        showAmount: getOrderedPerItemType(dish, additive) === 'many',
        totalPrice: calculateAdditiveOrderPrice(dish, additive),
      })),
    };
  },
);

// The total of an order is computed over the rows of its dishes.
export const orderTotals = computed(
  Orders,
  { idsByOrder: dishOrders.$idsByParent, rows: orderedDishes.$instances },
  (_, { idsByOrder, rows }, restaurant) =>
    (idsByOrder[restaurant] ?? []).reduce(
      (sum, id) => sum + (rows[id]?.totalPrice ?? 0),
      0,
    ),
);

// Placing an order is work over one order: every restaurant has its own, and
// several of them can be on the way at once. The request gets the order as it
// was at the moment of the click; until the answer comes the order is closed for
// changes (see `$isOrderLocked`), so what was sent is what the user sees.
export const submission = task(Orders, {
  effect: submitOrderFx,
  map: ({ id }, dishes: DishOrder[]) => ({ restaurant: id, dishes }),
});

sample({
  clock: orderSubmitted,
  source: {
    restaurant: $restaurantName,
    idsByOrder: dishOrders.$idsByParent,
    rows: DishOrders.$instances,
  },
  filter: ({ restaurant, idsByOrder }) =>
    (idsByOrder[restaurant] ?? []).length > 0,
  fn: ({ restaurant, idsByOrder, rows }) => ({
    id: restaurant,
    params: (idsByOrder[restaurant] ?? []).map(id => ({
      dish: rows[id]!.dish,
      additives: rows[id]!.additives,
    })),
  }),
  target: submission.start,
});

// A placed order is deleted together with its dishes.
sample({
  clock: submission.done,
  fn: ({ id }) => id,
  target: Orders.delete,
});

// The user goes back to the restaurants only from the order that was placed:
// by that time they may be choosing dishes somewhere else.
sample({
  clock: submission.done,
  source: $restaurantName,
  filter: (current, { id }) => current === id,
  target: restaurantsOpened,
});
