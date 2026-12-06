import {
  allSettled,
  attach,
  createEffect,
  createEvent,
  createStore,
  createWatch,
  type Effect,
  fork,
  serialize,
} from 'effector';
import { createAsyncAction } from 'effector-action';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { collection, collectionState, model } from '../lib';

// Примеры из руководства («Долгая транзакция»): код тот же, что на странице.

// --- Данные и сервер -----------------------------------------------------------

const Stock = collection({
  name: 'tx-stock',
  defaults: { left: 0, reserved: 0 },
});
const Orders = collection({
  name: 'tx-orders',
  defaults: { items: [] as string[], payment: '' },
});

const reserveFx = createEffect<string, void>();
const releaseFx = createEffect<string, void>();
const authorizeFx = createEffect<number, string>();
const captureFx = createEffect<string, void>();
const voidFx = createEffect<string, void>();

interface Cart {
  items: string[];
  total: number;
}

const reserved =
  (by: number) => (state: { left: number; reserved: number }) => ({
    ...state,
    reserved: state.reserved + by,
  });

// --- Транзакция: createAsyncAction -----------------------------------------------

// Вложенная транзакция: два запроса и своя отмена. Тип указан вручную: у эффекта
// действия ошибка имеет тип `unknown`, и без этого цель теряет тип результата.
const payFx = createAsyncAction({
  target: { authorizeFx, captureFx, voidFx },
  fn: async (target, amount: number) => {
    const authorization = await target.authorizeFx(amount);

    try {
      await target.captureFx(authorization);

      return authorization;
    } catch (error) {
      // Оплата отменяет собственный шаг и сообщает о неудаче наверх.
      await target.voidFx(authorization);

      throw error;
    }
  },
}) as Effect<number, string>;

const checkoutFx = createAsyncAction({
  source: { stock: Stock.$instances },
  target: {
    reserveFx,
    releaseFx,
    payFx,
    stockUpdated: Stock.update,
    orderCreated: Orders.create,
  },
  fn: async (target, getSource, cart: Cart) => {
    // Что отменить, если следующий шаг не удастся.
    const undo: (() => Promise<void>)[] = [];

    try {
      // Проверка до первых изменений.
      const { stock } = await getSource();

      if (cart.items.some(item => (stock[item]?.left ?? 0) < 1)) {
        throw new Error('Out of stock');
      }

      for (const item of cart.items) {
        await target.reserveFx(item);
        // Изменение в модели данных — тоже шаг транзакции со своей отменой.
        target.stockUpdated({ id: item, data: reserved(+1) });
        undo.push(async () => {
          await target.releaseFx(item);
          target.stockUpdated({ id: item, data: reserved(-1) });
        });
      }

      // Вложенная транзакция — обычный эффект среди целей.
      const payment = await target.payFx(cart.total);

      target.orderCreated({
        id: payment,
        data: { items: cart.items, payment },
      });

      return payment;
    } catch (error) {
      for (const step of undo.reverse()) {
        await step();
      }

      throw error;
    }
  },
});

// --- То же с экземпляром: состояние транзакции видно, пока она идёт ------------------

type Step = 'reserving' | 'paying' | 'rolling back';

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

// Эффект владеет экземпляром: поднимает его на время транзакции и убирает в конце.
const visibleCheckoutFx = Checkouts.effect(async (run, cart: Cart) => {
  const undo: (() => Promise<unknown>)[] = [];

  try {
    // Здесь товары можно резервировать параллельно.
    const reservations = await Promise.allSettled(
      cart.items.map(async item => {
        await run.call(() => reserveFx(item));
        undo.push(() => run.call(() => releaseFx(item)));
      }),
    );

    if (reservations.some(result => result.status === 'rejected')) {
      throw new Error('Reservation failed');
    }

    run.api.stepChanged('paying');

    return await run.call(() => payFx(cart.total));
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
        collectionState({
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
  const errorsOf = (fx: Effect<any, any, any>): string[] => {
    const errors: string[] = [];

    createWatch({
      unit: fx.failData,
      scope,
      fn: error => errors.push((error as Error).message),
    });

    return errors;
  };

  return { scope, log, gates, hold, tick, errorsOf };
}

const cart: Cart = { items: ['tea', 'cup'], total: 30 };

// `createAsyncAction` пишет ошибку обработчика в консоль; в тестах на отказ она ожидаема.
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('транзакция на createAsyncAction', () => {
  test('успех: шаги по порядку, модели изменены', async () => {
    const { scope, log } = setup();

    await allSettled(checkoutFx, { scope, params: cart });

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
  });

  test('сбой во вложенной транзакции: она отменяет свой шаг, внешняя — свои', async () => {
    const { scope, log, errorsOf } = setup({
      'capture:auth-30': 'Card declined',
    });
    const errors = errorsOf(checkoutFx);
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
  });

  test('сбой посреди шагов: отменяется то, что успело выполниться', async () => {
    const { scope, log, errorsOf } = setup({ 'reserve:cup': 'Busy' });
    const errors = errorsOf(checkoutFx);
    const before = scope.getState(Stock.$instances);

    await allSettled(checkoutFx, { scope, params: cart });

    expect(errors).toEqual(['Busy']);
    expect(log).toEqual(['reserve:tea', 'reserve:cup', 'release:tea']);
    expect(scope.getState(Stock.$instances)).toEqual(before);
  });

  test('проверка до изменений: ничего не тронуто и отменять нечего', async () => {
    const { scope, log, errorsOf } = setup();
    const errors = errorsOf(checkoutFx);

    await allSettled(checkoutFx, {
      scope,
      params: { items: ['tea', 'rare'], total: 10 },
    });

    expect(errors).toEqual(['Out of stock']);
    expect(log).toEqual([]);
  });
});

describe('транзакция с экземпляром', () => {
  test('состояние транзакции видно, пока она идёт, и исчезает в конце', async () => {
    const { scope, log, gates, hold, tick } = setup();

    hold.add('capture:auth-30');
    void allSettled(visibleCheckoutFx, { scope, params: cart });
    await tick();
    await tick();

    expect(Object.values(scope.getState(Checkouts.$instances))).toEqual([
      { step: 'paying' },
    ]);
    // Временное состояние в снимок не попадает.
    expect(Object.keys(serialize(scope))).toEqual(['effector-models:tx-stock']);

    gates['capture:auth-30']!();
    await allSettled(scope);

    // Резервирование шло параллельно, вложенная оплата — та же, что выше.
    expect(log).toEqual([
      'reserve:tea',
      'reserve:cup',
      'authorize:30',
      'capture:auth-30',
    ]);
    expect(scope.getState(Checkouts.$ids)).toEqual([]);
  });

  test('сбой в одной из параллельных веток: отменяется то, что успело выполниться', async () => {
    const { scope, log, errorsOf } = setup({ 'reserve:cup': 'Busy' });
    const errors = errorsOf(visibleCheckoutFx);

    await allSettled(visibleCheckoutFx, { scope, params: cart });

    expect(errors).toEqual(['Reservation failed']);
    expect(log).toEqual(['reserve:tea', 'reserve:cup', 'release:tea']);
    expect(scope.getState(Checkouts.$ids)).toEqual([]);
  });

  test('сбой во вложенной транзакции доходит до внешней после её собственной отмены', async () => {
    const { scope, log, errorsOf } = setup({
      'capture:auth-30': 'Card declined',
    });
    const errors = errorsOf(visibleCheckoutFx);

    await allSettled(visibleCheckoutFx, { scope, params: cart });

    expect(errors).toEqual(['Card declined']);
    expect(log.slice(-3)).toEqual([
      'void:auth-30',
      'release:cup',
      'release:tea',
    ]);
  });
});

// Обёртка в `attach` — обычный способ дать такому эффекту значения сторов на старте.
test('эффект с экземпляром оборачивается в attach, как любой другой', async () => {
  const { scope, log } = setup();
  const checkedFx = attach({
    source: Stock.$instances,
    effect: (stock, order: Cart) => {
      if (order.items.some(item => (stock[item]?.left ?? 0) < 1)) {
        throw new Error('Out of stock');
      }

      return visibleCheckoutFx(order);
    },
  });

  const refused = await allSettled(checkedFx, {
    scope,
    params: { items: ['rare'], total: 5 },
  });

  expect(refused.status).toBe('fail');
  expect(log).toEqual([]);

  await allSettled(checkedFx, { scope, params: cart });
  expect(log).toHaveLength(4);
});
