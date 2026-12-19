import { model, spawn, type Context } from '@effector-tools/models';
import { attach, createEffect, createStore } from 'effector';

import {
  authorizeFx,
  captureFx,
  confirmOrderFx,
  refundFx,
  releaseFx,
  reserveFx,
  voidFx,
} from '../api';
import type { Order, Reservation } from '../types';

export type PaymentStep = 'authorizing' | 'capturing' | 'voiding';

function createPayment(restaurant: string) {
  const Payments = model(
    () => {
      const capturePaymentFx = attach({ effect: captureFx });
      const voidPaymentFx = attach({ effect: voidFx });
      const $step = createStore<PaymentStep>('authorizing')
        .on(capturePaymentFx, () => 'capturing')
        .on(voidPaymentFx, () => 'voiding');

      const payFx = createEffect(async (amount: number) => {
        const payment = await authorizeFx(amount);
        try {
          await capturePaymentFx(payment);
          return payment;
        } catch (error) {
          await voidPaymentFx(payment);
          throw error;
        }
      });

      return { step: $step, payFx };
    },
    { serialize: 'ignore' },
  );

  return { Payments, payFx: spawn(Payments.payFx, { key: () => restaurant }) };
}

export type PlacementStep =
  | 'reserving'
  | 'paying'
  | 'confirming'
  | 'rolling back';

export interface Placing {
  order: Order;
  total: number;
}

export const Placements = model(
  ({ id, created }: Context<Placing>) => {
    const { Payments, payFx } = createPayment(id);
    // Each placement observes only its own requests.
    const reserveDishFx = attach({ effect: reserveFx });
    const releaseDishFx = attach({ effect: releaseFx });
    const confirmFx = attach({ effect: confirmOrderFx });
    const refundPaymentFx = attach({ effect: refundFx });

    const $dishes = createStore(0).on(
      created,
      (_, { order }) => order.dishes.length,
    );
    const $reserved = createStore(0)
      .on(reserveDishFx.done, count => count + 1)
      .on(releaseDishFx.done, count => count - 1);
    const $step = createStore<PlacementStep>('reserving')
      .on(payFx, () => 'paying')
      .on(confirmFx, () => 'confirming')
      .on([refundPaymentFx, releaseDishFx], () => 'rolling back');

    const reserveAllFx = createEffect(async ({ restaurant, dishes }: Order) => {
      const held: Reservation[] = [];
      // A late success must be included in the rollback even after a failure.
      const results = await Promise.allSettled(
        dishes.map(async ({ dish }) => {
          const reservation = { restaurant, dish };
          await reserveDishFx(reservation);
          held.push(reservation);
        }),
      );
      return {
        held,
        failed: results.find(result => result.status === 'rejected'),
      };
    });

    const placeFx = createEffect(async ({ order, total }: Placing) => {
      const { held, failed } = await reserveAllFx(order);
      let payment: string | undefined;
      try {
        if (failed) throw failed.reason;
        payment = await payFx(total);
        return await confirmFx({ ...order, payment });
      } catch (error) {
        // A failed refund must not prevent the kitchen from releasing the dishes.
        if (payment !== undefined) {
          try {
            await refundPaymentFx(payment);
          } catch (undoError) {
            console.error('A step of the rollback failed', undoError);
          }
        }
        for (const reservation of held.reverse()) {
          try {
            await releaseDishFx(reservation);
          } catch (undoError) {
            console.error('A step of the rollback failed', undoError);
          }
        }
        throw error;
      }
    });

    return {
      Payments,
      placeFx,
      dishes: $dishes,
      reserved: $reserved,
      step: $step,
    };
  },
  { serialize: 'ignore' },
);

export const placeOrderFx = spawn(Placements.placeFx, {
  key: ({ order }) => order.restaurant,
});
