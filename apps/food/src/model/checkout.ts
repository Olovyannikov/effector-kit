import { combine, createEvent, sample } from 'effector';

import type { AdditiveOrder } from '../types';
import { $dish, $draft, $missingAdditives } from './dish';
import { $currentOrder, Orders } from './orders';
import { $dishName, $restaurantName, menuOpened } from './route';

export const dishAddedToOrder = createEvent();

export const $isInOrder = combine(
  $currentOrder,
  $dishName,
  (order, dish) => order?.dishes.some(line => line.dish === dish) ?? false,
);

export const $isOrderLocked = $currentOrder.map(
  order => order?.locked ?? false,
);

// A dish goes into the order only if it is on the menu, with every required
// additive chosen, and not into an order that is being placed.
const dishOrdered = sample({
  clock: dishAddedToOrder,
  source: {
    restaurant: $restaurantName,
    dish: $dishName,
    found: $dish,
    additives: $draft,
    missing: $missingAdditives,
    locked: $isOrderLocked,
  },
  filter: ({ found, missing, locked }) =>
    found !== null && missing.length === 0 && !locked,
});

sample({
  clock: dishOrdered,
  fn: ({ restaurant, dish, additives }) => ({
    id: restaurant,
    payload: { dish, additives },
  }),
  target: Orders.events.dishAdded,
});

sample({
  clock: dishOrdered,
  fn: (): AdditiveOrder[] => [],
  target: $draft,
});

sample({ clock: dishOrdered, target: menuOpened });
