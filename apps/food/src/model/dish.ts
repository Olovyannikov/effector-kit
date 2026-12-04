import { lens, model } from '@effector-tools/models';
import { combine, createEvent, sample } from 'effector';
import type { Additive, AdditiveOrder } from '../types';
import { calculateDishOrderPrice, isAdditiveSimple } from './calculateUtils';
import { DishOrders } from './orders';
import { Dishes, dishId } from './restaurants';
import { $dishName, $restaurantName, dishOpened } from './route';

const noAdditives: Additive[] = [];

/** The dish of the current route. */
export const $dish = combine(
  Dishes.$instances,
  $restaurantName,
  $dishName,
  (instances, restaurant, dish) => {
    const id = dishId(restaurant, dish);

    return Object.hasOwn(instances, id) ? instances[id]! : null;
  },
);

export const $dishAdditives = $dish.map(dish => dish?.additives ?? noAdditives);

// What the user is choosing on the dish page: one instance per additive of the
// dish, created by the first choice. The id is the name of the additive.
export const DraftAdditives = model({
  name: 'draft-additives',
  defaults: { additive: '', choice: '', amount: 0 } as AdditiveOrder,
  autoCreate: true,
  events: {
    // The same choice again is one more portion; another choice starts over.
    chosen: (
      draft,
      { additive, choice }: { additive: string; choice: string },
    ) =>
      draft.choice === choice
        ? { ...draft, amount: draft.amount + 1 }
        : { additive, choice, amount: 1 },
    reduced: draft => ({ ...draft, amount: draft.amount - 1 }),
  },
});

const draft = lens(DraftAdditives);
const spent = draft.where(additive => additive.amount <= 0);

export const $draftAdditives = draft.$items;

export const additiveAdded = DraftAdditives.events.chosen.prepend(
  (payload: { additive: string; choice: string }) => ({
    id: payload.additive,
    payload,
  }),
);
export const additiveRemoved = createEvent<string>();

// Two writes in a row: take one portion away, then drop what has none left.
sample({
  clock: additiveRemoved,
  target: [
    DraftAdditives.events.reduced.prepend((additive: string) => ({
      id: additive,
    })),
    spent.delete.prepend(() => {}),
  ],
});

// Opening a dish that is already in the order continues from what was chosen.
sample({
  clock: dishOpened,
  source: { orders: DishOrders.$instances, restaurant: $restaurantName },
  fn: ({ orders, restaurant }, dish) => {
    const id = dishId(restaurant, dish);
    const ordered = Object.hasOwn(orders, id) ? orders[id]!.additives : [];

    return ordered.map(additive => ({ id: additive.additive, data: additive }));
  },
  target: DraftAdditives.set,
});

export const $currentDishTotalPrice = combine(
  $dish,
  $draftAdditives,
  (dish, additives) =>
    dish ? calculateDishOrderPrice(dish, { dish: dish.name, additives }) : 0,
);

/** Required groups of additives in which nothing is chosen yet. */
export const $missingAdditives = combine(
  $dishAdditives,
  DraftAdditives.$instances,
  (additives, chosen) =>
    additives
      .filter(
        additive =>
          !isAdditiveSimple(additive) &&
          additive.required &&
          !Object.hasOwn(chosen, additive.name),
      )
      .map(additive => additive.name),
);
