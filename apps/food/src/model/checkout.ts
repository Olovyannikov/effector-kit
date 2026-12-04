import { combine, createEvent, sample } from 'effector';
import { $draftAdditives, $missingAdditives, DraftAdditives } from './dish';
import { DishOrders, Orders, submission } from './orders';
import { dishId } from './restaurants';
import { $dishName, $restaurantName, menuOpened } from './route';

export const dishAddedToOrder = createEvent();

export const $isInOrder = combine(
  DishOrders.$instances,
  $restaurantName,
  $dishName,
  (orders, restaurant, dish) => Object.hasOwn(orders, dishId(restaurant, dish)),
);

// A dish goes into the order only with every required additive chosen.
const dishOrdered = sample({
  clock: dishAddedToOrder,
  source: {
    restaurant: $restaurantName,
    dish: $dishName,
    additives: $draftAdditives,
    missing: $missingAdditives,
  },
  filter: ({ missing }) => missing.length === 0,
});

// The order changed while it was being placed: what is on the way is no longer
// the order. The request is aborted, the user places the new order again.
sample({
  clock: dishOrdered,
  fn: ({ restaurant }) => restaurant,
  target: submission.abort,
});

sample({
  clock: dishOrdered,
  fn: ({ restaurant }) => ({ id: restaurant, data: { restaurant } }),
  target: Orders.upsert,
});

// `create` replaces a dish that is already in the order: adding it again
// updates the order instead of making a second line.
sample({
  clock: dishOrdered,
  fn: ({ restaurant, dish, additives }) => ({
    id: dishId(restaurant, dish),
    data: { restaurant, dish, additives },
  }),
  target: DishOrders.create,
});

sample({ clock: dishOrdered, target: [menuOpened, DraftAdditives.clear] });
