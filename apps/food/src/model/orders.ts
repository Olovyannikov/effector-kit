import { model } from '@effector-tools/models';
import {
  attach,
  combine,
  createEvent,
  createStore,
  sample,
  type StoreValue,
} from 'effector';

import type { DishOrder } from '../types';
import {
  calculateAdditiveOrderPrice,
  calculateDishOrderPrice,
  getOrderedPerItemType,
} from './calculateUtils';
import { Payments, Placements, placeOrderFx } from './placement';
import { type DishState, Dishes, dishId } from './restaurants';
import { $restaurantName, restaurantOpened, restaurantsOpened } from './route';

export interface OrderedAdditive {
  additive: string;
  choice: string;
  amount: number;
  /** The additive can be taken several times, so the amount is worth showing. */
  showAmount: boolean;
  totalPrice: number;
}

/** A line of an order as it is shown: what was chosen, with prices from the menu. */
export interface OrderLine {
  dish: string;
  totalPrice: number;
  additives: OrderedAdditive[];
}

// Adding a dish that is already in the order replaces its line.
const withLine = (lines: DishOrder[], line: DishOrder): DishOrder[] =>
  lines.some(({ dish }) => dish === line.dish)
    ? lines.map(current => (current.dish === line.dish ? line : current))
    : [...lines, line];

// An order stores only what was chosen; prices live in the menu. A dish that is
// gone from the menu cannot be ordered any more, so it has no line.
function priceLines(
  restaurant: string,
  lines: DishOrder[],
  menu: Record<string, DishState>,
): OrderLine[] {
  return lines.flatMap(line => {
    const key = dishId(restaurant, line.dish);

    if (!Object.hasOwn(menu, key)) {
      return [];
    }

    const dish = menu[key]!;

    return [
      {
        dish: line.dish,
        totalPrice: calculateDishOrderPrice(dish, line),
        additives: line.additives.map(additive => ({
          ...additive,
          showAmount: getOrderedPerItemType(dish, additive) === 'many',
          totalPrice: calculateAdditiveOrderPrice(dish, additive),
        })),
      },
    ];
  });
}

const totalOf = (lines: OrderLine[]) =>
  lines.reduce((sum, line) => sum + line.totalPrice, 0);

// One order per restaurant: the id of an instance is the name of the
// restaurant. Everything about an order is here: its lines, its total and how
// it is placed. It lives in the browser only, so it is not serialized.
export const Orders = model(
  ({ id }) => {
    const restaurant = id ?? '';
    const dishAdded = createEvent<DishOrder>();
    /** The name of the dish whose line goes away. */
    const dishRemoved = createEvent<string>();
    const submitted = createEvent();

    const $dishes = createStore<DishOrder[]>([]);
    const $lines = combine($dishes, Dishes.$instances, (dishes, menu) =>
      priceLines(restaurant, dishes, menu),
    );
    const $total = $lines.map(totalOf);

    // Placing is the transaction from `placement.ts`; the order only gives it
    // what it holds at the moment of the click.
    const submitFx = attach({
      source: { dishes: $dishes, total: $total },
      mapParams: (_: void, { dishes, total }) => ({
        order: { restaurant, dishes },
        total,
      }),
      effect: placeOrderFx,
    });

    // An order that is being placed is closed for changes. The transaction is
    // not aborted from the client: it may have taken the money already, and
    // placing the changed order again could make a second one. So the user
    // waits for the answer instead.
    const $locked = submitFx.pending;
    // Why the last placing failed; the order stays and can be placed again.
    const $error = createStore<string | null>(null)
      .on(submitFx.failData, (_, error) => error.message)
      .reset(submitFx, dishAdded, dishRemoved);

    sample({
      clock: dishAdded,
      source: { dishes: $dishes, locked: $locked },
      filter: ({ locked }) => !locked,
      fn: ({ dishes }, line) => withLine(dishes, line),
      target: $dishes,
    });

    sample({
      clock: dishRemoved,
      source: { dishes: $dishes, locked: $locked },
      filter: ({ locked }) => !locked,
      fn: ({ dishes }, dish) => dishes.filter(line => line.dish !== dish),
      target: $dishes,
    });

    sample({
      clock: submitted,
      source: { dishes: $dishes, locked: $locked },
      filter: ({ dishes, locked }) => dishes.length > 0 && !locked,
      fn: (): void => undefined,
      target: submitFx,
    });

    return {
      dishes: $dishes,
      lines: $lines,
      total: $total,
      locked: $locked,
      error: $error,
      dishAdded,
      dishRemoved,
      submitted,
    };
  },
  { serialize: 'ignore' },
);

export const orderSubmitted = createEvent();
export const orderLineRemoved = createEvent<string>();

// The order appears with the first visit and lives while the user browses
// other restaurants.
sample({ clock: restaurantOpened, target: Orders.create });

/** The order of the restaurant on the current route. */
export const $currentOrder = combine(
  Orders.$instances,
  $restaurantName,
  (orders, restaurant) =>
    Object.hasOwn(orders, restaurant) ? orders[restaurant]! : null,
);

sample({
  clock: orderSubmitted,
  source: $restaurantName,
  fn: id => ({ id }),
  target: Orders.events.submitted,
});

sample({
  clock: orderLineRemoved,
  source: $restaurantName,
  fn: (id, dish) => ({ id, payload: dish }),
  target: Orders.events.dishRemoved,
});

// The transaction is an ordinary effect, so the rest of the application learns
// that an order was placed from it.
export const orderPlaced = placeOrderFx.done.map(
  ({ params }) => params.order.restaurant,
);

sample({ clock: orderPlaced, target: Orders.delete });

type PlacementState = StoreValue<typeof Placements.$instances>[string];
type PaymentState = StoreValue<typeof Payments.$instances>[string];

const paymentSteps: Record<PaymentState['step'], string> = {
  authorizing: 'Оплата: держим деньги на карте',
  capturing: 'Оплата: списываем',
  voiding: 'Оплата: отпускаем деньги',
};

function describePlacement(
  placement: PlacementState,
  payment: PaymentState | undefined,
): string {
  switch (placement.step) {
    case 'reserving':
      return `Резервируем блюда: ${placement.reserved} из ${placement.dishes}`;
    case 'paying':
      return payment ? paymentSteps[payment.step] : 'Оплата';
    case 'confirming':
      return 'Подтверждаем заказ';
    case 'rolling back':
      return 'Отменяем то, что успели сделать';
  }
}

// The instances of a model effect get keys of their own, and the handler does
// not see them: the transaction of a restaurant is found by its field. Only
// orders that are being placed right now are in the list, so it is short.
const ofRestaurant = <State extends { restaurant: string }>(
  instances: Record<string, State>,
  restaurant: string,
) => Object.values(instances).find(state => state.restaurant === restaurant);

/**
 * How placing the current order goes, from the instances of the transaction
 * and of the payment nested in it; `null` — it is not being placed.
 */
export const $placementProgress = combine(
  Placements.$instances,
  Payments.$instances,
  $restaurantName,
  (placements, payments, restaurant) => {
    const placement = ofRestaurant(placements, restaurant);

    return placement
      ? describePlacement(placement, ofRestaurant(payments, restaurant))
      : null;
  },
);

// The user goes back to the restaurants only from the order that was placed:
// by that time they may be choosing dishes somewhere else.
sample({
  clock: orderPlaced,
  source: $restaurantName,
  filter: (current, placed) => current === placed,
  target: restaurantsOpened,
});
