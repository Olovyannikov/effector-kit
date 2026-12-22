import { combine, perform } from 'effector';

import { $dish, $draft, $missingAdditives } from './dish';
import { $currentOrder, Orders } from './orders';
import { $dishName, $restaurantName, menuOpened } from './route';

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
export const dishAddedToOrder = perform({
  source: {
    restaurant: $restaurantName,
    dish: $dishName,
    found: $dish,
    additives: $draft,
    missing: $missingAdditives,
    locked: $isOrderLocked,
  },
  target: { add: Orders.dishAdded, draft: $draft, openMenu: menuOpened },
  action: (target, { restaurant, dish, found, additives, missing, locked }) => {
    if (!found || missing.length || locked) return;
    target.add({ id: restaurant, payload: { dish, additives } });
    target.draft.reinit();
    target.openMenu();
  },
});
