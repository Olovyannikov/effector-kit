import {
  allSettled,
  createEffect,
  createEvent,
  createStore,
  createWatch,
  fork,
  serialize,
} from 'effector';
import { describe, expect, test } from 'vitest';

import { model, modelState } from '../lib';

// Пример из руководства («Долгая транзакция»): код тот же, что на странице.

// --- Данные и сервер -----------------------------------------------------------

const Stock = model({
  name: 'tx-stock',
  defaults: { left: 0, reserved: 0 },
});
const Orders = model({
  name: 'tx-orders',
  defaults: { items: [] as string[], payment: '' },
});

const reserveFx = createEffect<string, void>();
const releaseFx = createEffect<string, void>();
const authorizeFx = createEffect<number, string>();
const captureFx = createEffect<string, void>();
const voidFx = createEffect<string, void>();

// --- Вложенная транзакция: оплата ------------------------------------------------

const Payments = model(
  () => {
    const stepChanged = createEvent<'authorizing' | 'capturing'>();
    const $step = createStore<'authorizing' | 'capturing'>('authorizing').on(
      stepChanged,
      (_, step) => step,
    );

    return { step: $step, stepChanged };
  },
  { serialize: 'ignore' },
);

const payFx = Payments.effect(async (run, amount: number) => {
  const authorization = await run.call(() => authorizeFx(amount));

  try {
    run.api.stepChanged('capturing');
    await run.call(() => captureFx(authorization));

    return authorization;
  } catch (error) {
    // Оплата отменяет собственный шаг и сообщает о неудаче наверх.
    await run.call(() => voidFx(authorization));

    throw error;
  }
});

// --- Транзакция: оформление заказа -------------------------------------------------

type Step = 'reserving' | 'paying' | 'placing' | 'rolling back';

const Checkouts = model(
  () => {
    const stepChanged = createEvent<Step>();
    // Временное состояние: существует, только пока транзакция идёт.
    const $step = createStore<Step>('reserving').on(
      stepChanged,
      (_, step) => step,
    );

    return { step: $step, stepChanged };
  },
  { serialize: 'ignore' },
);

interface Cart {
  items: string[];
  total: number;
}

const checkoutFx = Checkouts.effect(async (run, cart: Cart) => {
  // Что отменить, если следующий шаг не удастся.
  const undo: (() => Promise<unknown>)[] = [];

  try {
    // Проверка до первых изменений: читается состояние другой модели.
    const stock = await run.read(Stock.$instances);

    if (cart.items.some(item => (stock[item]?.left ?? 0) < 1)) {
      throw new Error('Out of stock');
    }

    // Разветвлённый шаг: товары резервируются параллельно.
    const reservations = await Promise.allSettled(
      cart.items.map(async item => {
        await run.call(() => reserveFx(item));
        undo.push(() => run.call(() => releaseFx(item)));

        // Изменение в модели данных — тоже шаг транзакции со своей отменой.
        await run.call(() =>
          Stock.update({
            id: item,
            data: state => ({ ...state, reserved: state.reserved + 1 }),
          }),
        );
        undo.push(() =>
          run.call(() =>
            Stock.update({
              id: item,
              data: state => ({ ...state, reserved: state.reserved - 1 }),
            }),
          ),
        );
      }),
    );

    if (reservations.some(result => result.status === 'rejected')) {
      throw new Error('Reservation failed');
    }

    // Вложенная транзакция: у неё свой экземпляр и своя отмена.
    run.api.stepChanged('paying');

    const payment = await run.call(() => payFx(cart.total));

    run.api.stepChanged('placing');
    await run.call(() =>
      Orders.create({ id: payment, data: { items: cart.items, payment } }),
    );

    return payment;
  } catch (error) {
    run.api.stepChanged('rolling back');

    for (const step of undo.reverse()) {
      await step();
    }

    throw error;
  }
});

// --- Проверки ---------------------------------------------------------------------

function setup(refuse: Partial<Record<string, string>> = {}) {
  const log: string[] = [];
  const gates: Record<string, () => void> = {};
  // Сервер отвечает сразу; шаг, названный в `refuse`, отвечает ошибкой,
  // а шаг из `hold` ждёт команды теста.
  const hold = new Set<string>();
  const server =
    <Params, Result>(name: string, result: (params: Params) => Result) =>
    async (params: Params): Promise<Result> => {
      const call = `${name}:${String(params)}`;

      log.push(call);

      if (hold.has(call)) {
        await new Promise<void>(resolve => {
          gates[call] = resolve;
        });
      }

      if (refuse[call] !== undefined) {
        throw new Error(refuse[call]);
      }

      return result(params);
    };
  const scope = fork({
    values: [
      [
        Stock.$state,
        modelState({
          tea: { left: 5, reserved: 0 },
          cup: { left: 2, reserved: 0 },
          rare: { left: 0, reserved: 0 },
        }),
      ],
    ],
    handlers: [
      [reserveFx, server('reserve', () => undefined)],
      [releaseFx, server('release', () => undefined)],
      [authorizeFx, server('authorize', (amount: number) => `auth-${amount}`)],
      [captureFx, server('capture', () => undefined)],
      [voidFx, server('void', () => undefined)],
    ],
  });
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  const errors: string[] = [];

  createWatch({
    unit: checkoutFx.failData,
    scope,
    fn: error => errors.push((error as Error).message),
  });

  return { scope, log, gates, hold, tick, errors };
}

const cart: Cart = { items: ['tea', 'cup'], total: 30 };

describe('транзакция на эффекте, владеющем экземпляром', () => {
  test('успех: шаги видны, пока идут; в конце от транзакции ничего не остаётся', async () => {
    const { scope, log, gates, hold, tick } = setup();

    hold.add('capture:auth-30');
    void allSettled(checkoutFx, { scope, params: cart });
    await tick();
    await tick();

    // Идёт вложенная транзакция: видны обе, каждая со своим состоянием.
    expect(Object.values(scope.getState(Checkouts.$instances))).toEqual([
      { step: 'paying' },
    ]);
    expect(Object.values(scope.getState(Payments.$instances))).toEqual([
      { step: 'capturing' },
    ]);
    // Временное состояние транзакций в снимок не попадает.
    expect(Object.keys(serialize(scope))).toEqual(['effector-models:tx-stock']);

    gates['capture:auth-30']!();
    await allSettled(scope);

    expect(log).toEqual([
      'reserve:tea',
      'reserve:cup',
      'authorize:30',
      'capture:auth-30',
    ]);
    expect(scope.getState(Stock.$instances)).toMatchObject({
      tea: { reserved: 1 },
      cup: { reserved: 1 },
    });
    expect(scope.getState(Orders.$instances)).toEqual({
      'auth-30': { items: ['tea', 'cup'], payment: 'auth-30' },
    });
    expect(scope.getState(Checkouts.$keys)).toEqual([]);
    expect(scope.getState(Payments.$keys)).toEqual([]);
  });

  test('сбой во вложенной транзакции: она отменяет свой шаг, внешняя — свои', async () => {
    const { scope, log, errors } = setup({
      'capture:auth-30': 'Card declined',
    });
    const before = scope.getState(Stock.$instances);

    await allSettled(checkoutFx, { scope, params: cart });

    expect(errors).toEqual(['Card declined']);
    expect(log).toEqual([
      'reserve:tea',
      'reserve:cup',
      'authorize:30',
      'capture:auth-30',
      // вложенная транзакция
      'void:auth-30',
      // внешняя, в обратном порядке
      'release:cup',
      'release:tea',
    ]);
    expect(scope.getState(Stock.$instances)).toEqual(before);
    expect(scope.getState(Orders.$instances)).toEqual({});
    expect(scope.getState(Checkouts.$keys)).toEqual([]);
    expect(scope.getState(Payments.$keys)).toEqual([]);
  });

  test('сбой в одной из параллельных веток: отменяется то, что успело выполниться', async () => {
    const { scope, log, errors } = setup({ 'reserve:cup': 'Busy' });
    const before = scope.getState(Stock.$instances);

    await allSettled(checkoutFx, { scope, params: cart });

    expect(errors).toEqual(['Reservation failed']);
    expect(log).toEqual(['reserve:tea', 'reserve:cup', 'release:tea']);
    expect(scope.getState(Stock.$instances)).toEqual(before);
  });

  test('проверка до изменений: ничего не тронуто и отменять нечего', async () => {
    const { scope, log, errors } = setup();

    await allSettled(checkoutFx, {
      scope,
      params: { items: ['tea', 'rare'], total: 10 },
    });

    expect(errors).toEqual(['Out of stock']);
    expect(log).toEqual([]);
  });
});
