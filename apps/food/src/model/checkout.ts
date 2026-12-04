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

// An order that is being placed is closed for changes. Placing an order cannot
// be taken back from the client: aborting the request would not tell whether the
// backend has already accepted it, and placing the changed order again could
// make a second one. So the user waits for the answer instead.
export const $isOrderLocked = combine(
  submission.$pending,
  $restaurantName,
  (pending, restaurant) => Object.hasOwn(pending, restaurant),
);

// A dish goes into the order only with every required additive chosen.
const dishOrdered = sample({
  clock: dishAddedToOrder,
  source: {
    restaurant: $restaurantName,
    dish: $dishName,
    additives: $draftAdditives,
    missing: $missingAdditives,
    locked: $isOrderLocked,
  },
  filter: ({ missing, locked }) => missing.length === 0 && !locked,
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
