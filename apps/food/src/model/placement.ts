import { model, spawn } from '@effector-tools/models';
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
// of an instance that `spawn` brings up for one call and removes at the end.
// Nothing of it is serialized: a transaction does not survive a page reload.

export type PaymentStep = 'authorizing' | 'capturing' | 'voiding';

// The payment is a transaction of its own, nested in the placement: two
// requests and its own undo.
function createPayment(restaurant: string) {
  const Payments = model(
    () => {
      const stepChanged = createEvent<PaymentStep>();
      const $step = createStore<PaymentStep>('authorizing').on(
        stepChanged,
        (_, step) => step,
      );

      return { step: $step, stepChanged };
    },
    { serialize: 'ignore' },
  );

  const payFx = spawn(
    Payments,
    async (run, amount: number) => {
      const payment = await run.instance.call(() => authorizeFx(amount));

      try {
        run.stepChanged('capturing');
        await run.instance.call(() => captureFx(payment));

        return payment;
      } catch (error) {
        // The payment undoes its own step and reports the failure upwards.
        run.stepChanged('voiding');
        await run.instance.call(() => voidFx(payment));

        throw error;
      }
    },
    // The payment of a restaurant is found by the restaurant.
    { key: () => restaurant },
  );
  return { Payments, payFx };
}

export type PlacementStep =
  | 'reserving'
  | 'paying'
  | 'confirming'
  | 'rolling back';

export const Placements = model(
  ({ id }) => {
    const { Payments, payFx } = createPayment(id);
    const started = createEvent<{ dishes: number }>();
    const stepChanged = createEvent<PlacementStep>();
    const dishReserved = createEvent();
    const dishReleased = createEvent();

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
      Payments,
      payFx,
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

export const placeOrderFx = spawn(
  Placements,
  async (run, { order, total }: Placing): Promise<PlacedOrder> => {
    run.started({ dishes: order.dishes.length });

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

          await run.instance.call(() => reserveFx(reservation));
          run.dishReserved();
          undo.push(async () => {
            await run.instance.call(() => releaseFx(reservation));
            run.dishReleased();
          });
        }),
      );
      const failed = reservations.find(result => result.status === 'rejected');

      if (failed) {
        throw failed.reason;
      }

      run.stepChanged('paying');

      // The nested transaction is an ordinary effect: it undoes itself, and the
      // placement undoes what it did only after it succeeded.
      const payment = await run.payFx(total);

      undo.push(() => run.instance.call(() => refundFx(payment)));
      run.stepChanged('confirming');

      return await run.instance.call(() =>
        confirmOrderFx({ ...order, payment }),
      );
    } catch (error) {
      run.stepChanged('rolling back');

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
  // One placement per restaurant: a second one at the same time is an error.
  { key: ({ order }) => order.restaurant },
);
