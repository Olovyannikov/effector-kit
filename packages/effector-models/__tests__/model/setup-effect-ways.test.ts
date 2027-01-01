import {
  allSettled,
  createEffect,
  createEvent,
  createStore,
  createWatch,
  type Effect,
  fork,
  scopeBind,
} from 'effector';
import { createMutation as createFarfetchedMutation } from '@farfetched/core';
import { createAsyncAction } from 'effector-action';
import { createMutation, createQuery, invalidate } from 'effector-refetch';
import { describe, expect, test } from 'vitest';

import { model } from '../../lib/legacy';

// Пример из руководства («Как работает effect»): код тот же, что на странице.
// Один и тот же процесс записан тремя способами.

interface Cart {
  item: string;
  total: number;
}

const reserveFx = createEffect<string, void>();
const payFx = createEffect<number, string>();

type Step = 'reserving' | 'paying';

// Что у идущего процесса видно снаружи.
const Checkouts = model(
  () => {
    const stepChanged = createEvent<Step>();
    const $step = createStore<Step>('reserving').on(
      stepChanged,
      (_, step) => step,
    );

    return { step: $step, stepChanged };
  },
  { serialize: 'ignore' },
);

// 1. Руками: обычный эффект, который сам заводит и убирает экземпляр.
let runs = 0;

const byHandFx = createEffect(async (cart: Cart) => {
  const id = `checkout-${(runs += 1)}`;
  // После первого `await` обработчик теряет scope, поэтому всё, что понадобится
  // позже, привязывается к нему заранее.
  const remove = scopeBind(Checkouts.delete, { safe: true });
  const stepChanged = scopeBind(Checkouts.events.stepChanged, { safe: true });
  const pay = scopeBind(payFx, { safe: true });

  Checkouts.create(id);

  try {
    await reserveFx(cart.item);
    stepChanged({ id, payload: 'paying' });

    return await pay(cart.total);
  } finally {
    remove(id);
  }
});

// 2. `effect`: то же самое, но ключ, экземпляр и scope — забота коллекции.
const checkoutFx = Checkouts.effect(async (run, cart: Cart) => {
  await run.call(() => reserveFx(cart.item));
  run.api.stepChanged('paying');

  return run.call(() => payFx(cart.total));
});

// 3. Без экземпляра: когда ход процесса показывать не нужно.
const plainFx = createAsyncAction({
  target: { reserveFx, payFx },
  fn: async (target, cart: Cart) => {
    await target.reserveFx(cart.item);

    return target.payFx(cart.total);
  },
});

// Эффект, созданный через `effect`, — обычный эффект, поэтому библиотеки запросов
// принимают его как сайд-эффект.

// Farfetched: мутация со статусом, повторами и всем остальным, что он умеет.
const checkoutMutation = createFarfetchedMutation({ effect: checkoutFx });

// effector-refetch: после оформления список заказов загружается заново.
const fetchOrdersFx = createEffect<void, string[]>();
const ordersQuery = createQuery({ effect: fetchOrdersFx });
const checkout = createMutation({ effect: checkoutFx });

invalidate({ on: checkout, refetch: ordersQuery });

function setup() {
  const log: string[] = [];
  let release = (): void => {};
  const scope = fork({
    handlers: [
      [
        reserveFx,
        async (item: string) => {
          log.push(`reserve:${item}`);
        },
      ],
      [
        fetchOrdersFx,
        async () => {
          log.push('orders');

          return [];
        },
      ],
      [
        payFx,
        async (total: number) => {
          log.push(`pay:${total}`);
          // Оплата ждёт команды теста: так видно состояние посреди работы.
          await new Promise<void>(resolve => {
            release = resolve;
          });

          return `paid-${total}`;
        },
      ],
    ],
  });
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  const running = () => Object.values(scope.getState(Checkouts.$instances));

  return { scope, log, tick, running, release: () => release() };
}

const cart: Cart = { item: 'tea', total: 30 };

describe('один процесс — три способа записи', () => {
  for (const [name, fx] of [
    ['руками', byHandFx],
    ['effect', checkoutFx],
  ] as [string, Effect<Cart, string>][]) {
    test(`${name}: экземпляр есть, пока эффект идёт, и исчезает в конце`, async () => {
      const { scope, log, tick, running, release } = setup();
      expect(running()).toEqual([]);

      const settled = allSettled(fx, { scope, params: cart });

      // Экземпляр появляется сразу, в начальном состоянии.
      expect(running()).toEqual([{ step: 'reserving' }]);

      await tick();
      await tick();

      // Процесс идёт: у него есть экземпляр с состоянием.
      expect(running()).toEqual([{ step: 'paying' }]);

      release();

      expect(await settled).toEqual({ status: 'done', value: 'paid-30' });
      expect(log).toEqual(['reserve:tea', 'pay:30']);
      expect(running()).toEqual([]);
    });
  }

  test('createAsyncAction: тот же результат, экземпляра нет', async () => {
    const { scope, log, tick, running, release } = setup();
    const settled = allSettled(plainFx, { scope, params: cart });

    await tick();
    await tick();
    expect(running()).toEqual([]);

    release();

    expect(await settled).toMatchObject({ status: 'done', value: 'paid-30' });
    expect(log).toEqual(['reserve:tea', 'pay:30']);
  });

  test('effect: два вызова — два экземпляра с разными ключами', async () => {
    const { scope, tick, running } = setup();

    void allSettled(checkoutFx, { scope, params: cart });
    void allSettled(checkoutFx, { scope, params: { item: 'cup', total: 5 } });
    await tick();
    await tick();

    expect(running()).toHaveLength(2);
    expect(new Set(scope.getState(Checkouts.$ids)).size).toBe(2);
  });
});

describe('effect как сайд-эффект библиотек запросов', () => {
  test('Farfetched: у мутации есть и свой статус, и экземпляр с состоянием', async () => {
    const { scope, tick, running, release } = setup();
    const results: string[] = [];

    createWatch({
      unit: checkoutMutation.finished.success,
      scope,
      fn: ({ result }) => results.push(result),
    });

    void allSettled(checkoutMutation.start, { scope, params: cart });
    await tick();
    await tick();

    expect(scope.getState(checkoutMutation.$pending)).toBe(true);
    expect(running()).toEqual([{ step: 'paying' }]);

    release();
    await allSettled(scope);

    expect(results).toEqual(['paid-30']);
    expect(scope.getState(checkoutMutation.$pending)).toBe(false);
    expect(running()).toEqual([]);
  });

  test('effector-refetch: после мутации запрос повторяется', async () => {
    const { scope, log, tick, running, release } = setup();

    await allSettled(ordersQuery.start, { scope });
    void allSettled(checkout.mutate, { scope, params: cart });
    await tick();
    await tick();

    expect(running()).toEqual([{ step: 'paying' }]);

    release();
    await allSettled(scope);

    expect(log).toEqual(['orders', 'reserve:tea', 'pay:30', 'orders']);
    expect(running()).toEqual([]);
  });
});
