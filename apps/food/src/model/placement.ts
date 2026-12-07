import { model } from '@effector-tools/models';
import { createEvent, createStore } from 'effector';

import {
  authorizeFx,
  captureFx,
  confirmOrderFx,
  refundFx,
  releaseFx,
  reserveFx,
  voidFx,
} from '../api';
import type { Order, PlacedOrder, Reservation } from '../types';

// Placing an order is a transaction: reserve every dish, pay, confirm. If a
// step fails, what was done before it is undone in the reverse order. Its state
// is temporary: it exists only while the transaction runs, so it is the state
// of an instance that `effect` brings up for one call and removes at the end.
// Nothing of it is serialized: a transaction does not survive a page reload.

export type PaymentStep = 'authorizing' | 'capturing' | 'voiding';

// The payment is a transaction of its own, nested in the placement: two
// requests and its own undo.
export const Payments = model(
  () => {
    const started = createEvent<string>();
    const stepChanged = createEvent<PaymentStep>();
    const $restaurant = createStore('').on(
      started,
      (_, restaurant) => restaurant,
    );
    const $step = createStore<PaymentStep>('authorizing').on(
      stepChanged,
      (_, step) => step,
    );

    return { restaurant: $restaurant, step: $step, started, stepChanged };
  },
  { serialize: 'ignore' },
);

export const payFx = Payments.effect(
  async (
    run,
    { restaurant, amount }: { restaurant: string; amount: number },
  ) => {
    run.api.started(restaurant);

    const payment = await run.call(() => authorizeFx(amount));

    try {
      run.api.stepChanged('capturing');
      await run.call(() => captureFx(payment));

      return payment;
    } catch (error) {
      // The payment undoes its own step and reports the failure upwards.
      run.api.stepChanged('voiding');
      await run.call(() => voidFx(payment));

      throw error;
    }
  },
);

export type PlacementStep =
  | 'reserving'
  | 'paying'
  | 'confirming'
  | 'rolling back';

export const Placements = model(
  () => {
    const started = createEvent<{ restaurant: string; dishes: number }>();
    const stepChanged = createEvent<PlacementStep>();
    const dishReserved = createEvent();
    const dishReleased = createEvent();

    const $restaurant = createStore('').on(
      started,
      (_, { restaurant }) => restaurant,
    );
    const $dishes = createStore(0).on(started, (_, { dishes }) => dishes);
    // Dishes the kitchen holds right now: grows while reserving, shrinks while
    // rolling back.
    const $reserved = createStore(0)
      .on(dishReserved, count => count + 1)
      .on(dishReleased, count => count - 1);
    const $step = createStore<PlacementStep>('reserving').on(
      stepChanged,
      (_, step) => step,
    );

    return {
      restaurant: $restaurant,
      dishes: $dishes,
      reserved: $reserved,
      step: $step,
      started,
      stepChanged,
      dishReserved,
      dishReleased,
    };
  },
  { serialize: 'ignore' },
);

export interface Placing {
  order: Order;
  total: number;
}

export const placeOrderFx = Placements.effect(
  async (run, { order, total }: Placing): Promise<PlacedOrder> => {
    run.api.started({
      restaurant: order.restaurant,
      dishes: order.dishes.length,
    });

    // What to undo if a later step fails.
    const undo: (() => Promise<unknown>)[] = [];

    try {
      // The dishes are reserved in parallel. `allSettled`, not `all`: every
      // branch has to finish before the rollback starts, or a dish reserved
      // after it would stay held.
      const reservations = await Promise.allSettled(
        order.dishes.map(async ({ dish }) => {
          const reservation: Reservation = {
            restaurant: order.restaurant,
            dish,
          };

          await run.call(() => reserveFx(reservation));
          run.api.dishReserved();
          undo.push(async () => {
            await run.call(() => releaseFx(reservation));
            run.api.dishReleased();
          });
        }),
      );
      const failed = reservations.find(result => result.status === 'rejected');

      if (failed) {
        throw failed.reason;
      }

      run.api.stepChanged('paying');

      // The nested transaction is an ordinary effect: it undoes itself, and the
      // placement undoes what it did only after it succeeded.
      const payment = await run.call(() =>
        payFx({ restaurant: order.restaurant, amount: total }),
      );

      undo.push(() => run.call(() => refundFx(payment)));
      run.api.stepChanged('confirming');

      return await run.call(() => confirmOrderFx({ ...order, payment }));
    } catch (error) {
      run.api.stepChanged('rolling back');

      // Every step is undone even if one of them fails: a failed refund must not
      // leave the dishes held. The original error is what the user sees.
      for (const step of undo.reverse()) {
        try {
          await step();
        } catch (undoError) {
          console.error('A step of the rollback failed', undoError);
        }
      }

      throw error;
    }
  },
);
