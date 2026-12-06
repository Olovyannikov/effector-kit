import { combine, createEvent, createStore, sample } from 'effector';

import type { Additive, AdditiveOrder } from '../types';
import { calculateDishOrderPrice, isAdditiveSimple } from './calculateUtils';
import { Orders } from './orders';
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

// The same choice again is one more portion; another choice starts over.
function chooseAdditive(
  draft: AdditiveOrder[],
  { additive, choice }: { additive: string; choice: string },
): AdditiveOrder[] {
  const current = draft.find(entry => entry.additive === additive);

  if (!current) {
    return [...draft, { additive, choice, amount: 1 }];
  }

  const next =
    current.choice === choice
      ? { ...current, amount: current.amount + 1 }
      : { additive, choice, amount: 1 };

  return draft.map(entry => (entry === current ? next : entry));
}

// One portion less; with the last portion the additive itself goes away.
const reduceAdditive = (draft: AdditiveOrder[], additive: string) =>
  draft.flatMap(entry =>
    entry.additive !== additive
      ? [entry]
      : entry.amount > 1
        ? [{ ...entry, amount: entry.amount - 1 }]
        : [],
  );

export const additiveAdded = createEvent<{
  additive: string;
  choice: string;
}>();
export const additiveRemoved = createEvent<string>();

// What the user is choosing on the page of a dish. There is one draft at a
// time, so it is a plain store.
export const $draft = createStore<AdditiveOrder[]>([])
  .on(additiveAdded, chooseAdditive)
  .on(additiveRemoved, reduceAdditive);

// Opening a dish that is already in the order continues from what was chosen.
sample({
  clock: dishOpened,
  source: { orders: Orders.$instances, restaurant: $restaurantName },
  fn: ({ orders, restaurant }, dish) =>
    (Object.hasOwn(orders, restaurant)
      ? orders[restaurant]!.dishes.find(line => line.dish === dish)?.additives
      : undefined) ?? [],
  target: $draft,
});

export const $currentDishTotalPrice = combine(
  $dish,
  $draft,
  (dish, additives) =>
    dish ? calculateDishOrderPrice(dish, { dish: dish.name, additives }) : 0,
);

/** Required groups of additives in which nothing is chosen yet. */
export const $missingAdditives = combine(
  $dishAdditives,
  $draft,
  (additives, draft) =>
    additives
      .filter(
        additive =>
          !isAdditiveSimple(additive) &&
          additive.required &&
          !draft.some(entry => entry.additive === additive.name),
      )
      .map(additive => additive.name),
);
