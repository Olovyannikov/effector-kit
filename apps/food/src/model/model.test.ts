import { allSettled, type Effect, fork, type Scope } from 'effector';
import { describe, expect, test, vi } from 'vitest';

import { backend } from '../api/backend';
import { restaurants } from '../api/mocks';
import type { Reservation, Restaurant } from '../types';
import {
  $currentDishTotalPrice,
  $draft,
  $isInOrder,
  $isOrderLocked,
  $missingAdditives,
  $placementProgress,
  $route,
  additiveAdded,
  additiveRemoved,
  appStarted,
  captureFx,
  confirmOrderFx,
  dishAddedToOrder,
  dishId,
  dishes,
  Dishes,
  dishOpened,
  loadRestaurantsFx,
  Orders,
  orderSubmitted,
  Placements,
  placeOrderFx,
  refundFx,
  releaseFx,
  reserveFx,
  restaurantOpened,
  Restaurants,
  voidFx,
} from './index';

const CAFE = 'Кафе у дома';
const BELLA = 'La Bella Vita';
const bellaPayments = Placements.instances.at(BELLA).instance.models.Payments;
const cafePayments = Placements.instances.at(CAFE).instance.models.Payments;

type Handlers = Map<Effect<any, any, any>, (params: any) => unknown>;

async function start(overrides: Handlers = new Map()) {
  const answer: { restaurants: Restaurant[] } = { restaurants };
  const scope = fork({
    handlers: backend(
      new Map([[loadRestaurantsFx, () => answer.restaurants], ...overrides]),
    ),
  });

  await allSettled(appStarted, { scope });

  return { scope, answer };
}

const open = async (scope: Scope, restaurant: string, dish?: string) => {
  await allSettled(restaurantOpened, { scope, params: restaurant });

  if (dish !== undefined) {
    await allSettled(dishOpened, { scope, params: dish });
  }
};

const orderOf = (scope: Scope, restaurant: string) =>
  scope.getState(Orders.instances.$state)[restaurant];

const add = (scope: Scope, additive: string, choice = additive) =>
  allSettled(additiveAdded, { scope, params: { additive, choice } });

describe('меню с бэкенда', () => {
  test('вложенный ответ раскладывается на рестораны и их блюда', async () => {
    const { scope } = await start();

    expect(scope.getState(Restaurants.instances.$ids)).toEqual([
      CAFE,
      BELLA,
      'Green & Fit',
    ]);
    expect(scope.getState(dishes.$idsByParent)[CAFE]).toEqual([
      `${CAFE}/Латте`,
      `${CAFE}/Тост с авокадо и яйцом пашот`,
      `${CAFE}/Лимонный сорбет`,
      `${CAFE}/Утиная грудка`,
    ]);
    expect(
      scope.getState(Dishes.instances.$state)[`${CAFE}/Латте`]?.price,
    ).toBe(900);
  });

  test('разделитель в названии ресторана или блюда не создаёт одинаковых id', () => {
    expect(dishId('A/B', 'C')).not.toBe(dishId('A', 'B/C'));
    expect(dishId('A/B', 'C')).not.toBe(dishId('A~1B', 'C'));
  });

  test('свежий ответ сохраняет ссылки на блюда и задаёт порядок меню', async () => {
    const { scope, answer } = await start();
    const before = scope.getState(Dishes.instances.$state);
    const cafe = scope.getState(Restaurants.instances.$state)[CAFE];
    const ids = scope.getState(dishes.$idsByParent)[CAFE]!;
    answer.restaurants = structuredClone(restaurants);
    answer.restaurants[0]!.dishes.reverse();
    await allSettled(appStarted, { scope });
    expect(scope.getState(dishes.$idsByParent)[CAFE]).toEqual(
      [...ids].reverse(),
    );
    expect(scope.getState(Restaurants.instances.$state)[CAFE]).toBe(cafe);
    for (const id of ids)
      expect(scope.getState(Dishes.instances.$state)[id]).toBe(before[id]);
  });

  test('удаление блюда затрагивает только заказ его ресторана, пустой заказ не отправляется', async () => {
    const reserve = vi.fn();
    const { scope, answer } = await start(new Map([[reserveFx, reserve]]));
    const dish = { name: 'Суп', description: '', price: 300, additives: [] };
    answer.restaurants = restaurants.map((restaurant, index) => ({
      ...restaurant,
      dishes: [{ ...dish, price: 300 + index }],
    }));
    await allSettled(appStarted, { scope });
    for (const restaurant of [CAFE, BELLA]) {
      await open(scope, restaurant, dish.name);
      await allSettled(dishAddedToOrder, { scope });
    }
    expect(orderOf(scope, CAFE)?.total).toBe(300);
    expect(orderOf(scope, BELLA)?.total).toBe(301);
    answer.restaurants[1] = { ...answer.restaurants[1]!, dishes: [] };
    await allSettled(appStarted, { scope });
    await allSettled(orderSubmitted, { scope });
    expect(reserve).not.toHaveBeenCalled();
    expect(orderOf(scope, BELLA)?.dishes).toEqual([]);
    expect(orderOf(scope, CAFE)?.total).toBe(300);
  });

  test('блюдо, которого нет в меню, в заказ не попадает', async () => {
    const { scope } = await start();

    await open(scope, BELLA, 'Блюдо, которого нет');
    await allSettled(dishAddedToOrder, { scope });

    expect(orderOf(scope, BELLA)?.dishes ?? []).toEqual([]);
  });

  test('повторная загрузка сохраняет заказ; блюдо, пропавшее из меню, уходит из заказа', async () => {
    const reserve = vi.fn();
    const { scope, answer } = await start(new Map([[reserveFx, reserve]]));
    await open(scope, BELLA, 'Панна Котта');
    await allSettled(dishAddedToOrder, { scope });
    await allSettled(dishOpened, { scope, params: 'Салат Цезарь' });
    await allSettled(dishAddedToOrder, { scope });
    const before = scope.getState(Restaurants.instances.$state)[CAFE];

    answer.restaurants = restaurants.map(restaurant =>
      restaurant.name === BELLA
        ? {
            ...restaurant,
            dishes: restaurant.dishes
              .filter(dish => dish.name !== 'Панна Котта')
              .map(dish =>
                dish.name === 'Салат Цезарь' ? { ...dish, price: 3100 } : dish,
              ),
          }
        : restaurant,
    );
    await allSettled(appStarted, { scope });

    expect(scope.getState(Restaurants.instances.$state)[CAFE]).toBe(before);
    expect(orderOf(scope, BELLA)?.lines.map(line => line.dish)).toEqual([
      'Салат Цезарь',
    ]);
    expect(orderOf(scope, BELLA)?.total).toBe(3100);
    await allSettled(orderSubmitted, { scope });
    expect(reserve.mock.calls).toEqual([
      [{ restaurant: BELLA, dish: 'Салат Цезарь' }],
    ]);
  });
});

describe('добавки блюда', () => {
  test('добавку «много» можно брать несколько раз и убирать по одной', async () => {
    const { scope } = await start();
    await open(scope, CAFE, 'Латте');

    await add(scope, 'Сахар');
    await add(scope, 'Сахар');
    expect(scope.getState($draft)).toEqual([
      { additive: 'Сахар', choice: 'Сахар', amount: 2 },
    ]);
    expect(scope.getState($currentDishTotalPrice)).toBe(1000);

    await allSettled(additiveRemoved, { scope, params: 'Сахар' });
    expect(scope.getState($draft)[0]?.amount).toBe(1);

    await allSettled(additiveRemoved, { scope, params: 'Сахар' });
    expect(scope.getState($draft)).toEqual([]);
  });

  test('в группе выбран один вариант: другой заменяет его', async () => {
    const { scope } = await start();
    await open(scope, CAFE, 'Латте');

    await add(scope, 'Сироп', 'Ванильный сироп');
    await add(scope, 'Сироп', 'Ореховый сироп');

    expect(scope.getState($draft)).toEqual([
      { additive: 'Сироп', choice: 'Ореховый сироп', amount: 1 },
    ]);
  });

  test('без обязательной добавки блюдо в заказ не попадает', async () => {
    const { scope } = await start();
    await open(scope, CAFE, 'Латте');

    expect(scope.getState($missingAdditives)).toEqual(['Зёрна']);
    await allSettled(dishAddedToOrder, { scope });
    expect(orderOf(scope, CAFE)?.dishes).toEqual([]);
    expect(scope.getState($route).name).toBe('dish');

    await add(scope, 'Зёрна', 'Индонезийский кофе');
    expect(scope.getState($missingAdditives)).toEqual([]);
    await allSettled(dishAddedToOrder, { scope });

    expect(scope.getState($route)).toEqual({ name: 'menu', restaurant: CAFE });
    expect(scope.getState($draft)).toEqual([]);
    expect(orderOf(scope, CAFE)?.total).toBe(1050);
  });
});

describe('заказ', () => {
  async function withLatte(overrides?: Handlers) {
    const context = await start(overrides);
    const { scope } = context;

    await open(scope, CAFE, 'Латте');
    await add(scope, 'Сахар');
    await add(scope, 'Сахар');
    await add(scope, 'Зёрна', 'Индонезийский кофе');
    await allSettled(dishAddedToOrder, { scope });

    return context;
  }

  test('изменение цены добавки пересчитывает заказ и сохраняет выбор', async () => {
    const { scope, answer } = await withLatte();
    const before = orderOf(scope, CAFE)!.dishes;
    answer.restaurants = structuredClone(restaurants);
    const latte = answer.restaurants[0]!.dishes.find(
      dish => dish.name === 'Латте',
    )!;
    latte.additives = latte.additives.map(item =>
      item.name === 'Сахар' ? { ...item, price: 75 } : item,
    );
    await allSettled(appStarted, { scope });
    expect(orderOf(scope, CAFE)?.dishes).toBe(before);
    expect(orderOf(scope, CAFE)?.total).toBe(1200);
  });

  test('строки заказа: цены из меню, количество — только у добавок «много»', async () => {
    const { scope } = await withLatte();

    expect(orderOf(scope, CAFE)?.lines).toEqual([
      {
        dish: 'Латте',
        totalPrice: 1150,
        additives: [
          {
            additive: 'Сахар',
            choice: 'Сахар',
            amount: 2,
            showAmount: true,
            totalPrice: 100,
          },
          {
            additive: 'Зёрна',
            choice: 'Индонезийский кофе',
            amount: 1,
            showAmount: false,
            totalPrice: 150,
          },
        ],
      },
    ]);
    expect(orderOf(scope, CAFE)?.total).toBe(1150);
  });

  test('блюдо из заказа открывается с выбранными добавками и обновляется, а не дублируется', async () => {
    const { scope } = await withLatte();

    await allSettled(dishOpened, { scope, params: 'Латте' });
    expect(scope.getState($isInOrder)).toBe(true);
    expect(scope.getState($draft)).toHaveLength(2);

    await allSettled(additiveRemoved, { scope, params: 'Сахар' });
    await allSettled(dishAddedToOrder, { scope });

    expect(orderOf(scope, CAFE)?.dishes.map(line => line.dish)).toEqual([
      'Латте',
    ]);
    expect(orderOf(scope, CAFE)?.total).toBe(1100);
  });

  test('у каждого ресторана свой заказ', async () => {
    const { scope } = await withLatte();

    await open(scope, BELLA, 'Панна Котта');
    await allSettled(dishAddedToOrder, { scope });

    expect(scope.getState(Orders.instances.$ids)).toEqual([CAFE, BELLA]);
    expect(orderOf(scope, CAFE)?.total).toBe(1150);
  });

  test('оформленный заказ удаляется, пользователь возвращается к ресторанам', async () => {
    const { scope } = await withLatte();
    await open(scope, BELLA, 'Панна Котта');
    await allSettled(dishAddedToOrder, { scope });
    await open(scope, CAFE);

    await allSettled(orderSubmitted, { scope });

    expect(scope.getState(Orders.instances.$ids)).toEqual([BELLA]);
    expect(scope.getState($route)).toEqual({ name: 'restaurants' });
  });

  test('на подтверждение уходит сам заказ с оплатой', async () => {
    const confirmed: unknown[] = [];
    const { scope } = await withLatte(
      new Map([
        [
          confirmOrderFx,
          (order: unknown) => {
            confirmed.push(order);

            return order;
          },
        ],
      ]),
    );

    await allSettled(orderSubmitted, { scope });

    expect(confirmed).toEqual([
      {
        restaurant: CAFE,
        payment: 'payment-1',
        dishes: [
          {
            dish: 'Латте',
            additives: [
              { additive: 'Сахар', choice: 'Сахар', amount: 2 },
              { additive: 'Зёрна', choice: 'Индонезийский кофе', amount: 1 },
            ],
          },
        ],
      },
    ]);
  });
});

describe('оформление — транзакция', () => {
  // A request of the backend that answers when the test says so.
  function controlled<Params>(name: string, log: string[]) {
    const calls: { params: Params; answer: (error?: Error) => void }[] = [];
    const handler = (params: Params) => {
      log.push(`${name}:${label(params)}`);

      return new Promise<void>((resolve, reject) => {
        calls.push({
          params,
          answer: error => (error ? reject(error) : resolve()),
        });
      });
    };

    return { calls, handler };
  }

  // A reservation is logged by its dish, an order by its restaurant.
  const label = (params: unknown) =>
    typeof params !== 'object' || params === null
      ? String(params)
      : 'dish' in params
        ? (params as Reservation).dish
        : (params as { restaurant: string }).restaurant;

  const tick = () => new Promise(resolve => setTimeout(resolve, 0));

  // Every request is logged; the ones a test controls answer on its command.
  async function placing(controlledFx: Effect<any, any, any>[] = []) {
    const log: string[] = [];
    const names = new Map<Effect<any, any, any>, string>([
      [reserveFx, 'reserve'],
      [releaseFx, 'release'],
      [captureFx, 'capture'],
      [voidFx, 'void'],
      [refundFx, 'refund'],
      [confirmOrderFx, 'confirm'],
    ]);
    const control = new Map(
      controlledFx.map(fx => [fx, controlled(names.get(fx)!, log)]),
    );
    const logged = (
      fx: Effect<any, any, any>,
      answer: (params: any) => unknown,
    ) =>
      [
        fx,
        (params: unknown) => {
          log.push(`${names.get(fx)}:${label(params)}`);

          return answer(params);
        },
      ] as const;
    const overrides: Handlers = new Map([
      logged(reserveFx, () => undefined),
      logged(releaseFx, () => undefined),
      logged(captureFx, () => undefined),
      logged(voidFx, () => undefined),
      logged(refundFx, () => undefined),
      logged(confirmOrderFx, order => order),
      ...[...control].map(([fx, { handler }]) => [fx, handler] as const),
    ]);
    const { scope } = await start(overrides);

    // `allSettled` would wait for the requests that are still on the way.
    const visit = async (restaurant: string, dish?: string) => {
      void allSettled(restaurantOpened, { scope, params: restaurant });
      await tick();

      if (dish !== undefined) {
        void allSettled(dishOpened, { scope, params: dish });
        await tick();
      }
    };
    const order = async (restaurant: string, dish: string) => {
      await visit(restaurant, dish);
      void allSettled(dishAddedToOrder, { scope });
      await tick();
    };
    const submit = async (restaurant: string) => {
      await visit(restaurant);
      void allSettled(orderSubmitted, { scope });
      await tick();
    };
    const calls = (fx: Effect<any, any, any>) => control.get(fx)!.calls;

    return { scope, log, order, submit, calls, tick };
  }

  test('блюда резервируются параллельно, ход виден, после подтверждения временных экземпляров нет', async () => {
    const { scope, log, order, submit, calls, tick } = await placing([
      reserveFx,
      captureFx,
    ]);

    await order(BELLA, 'Панна Котта');
    await order(BELLA, 'Салат Цезарь');
    await submit(BELLA);

    // Both reservations are on the way at once.
    expect(log).toEqual(['reserve:Панна Котта', 'reserve:Салат Цезарь']);
    expect(scope.getState($placementProgress)).toBe(
      'Резервируем блюда: 0 из 2',
    );
    expect(scope.getState($isOrderLocked)).toBe(true);

    calls(reserveFx)[1]!.answer();
    await tick();
    expect(scope.getState($placementProgress)).toBe(
      'Резервируем блюда: 1 из 2',
    );

    calls(reserveFx)[0]!.answer();
    await tick();

    // The nested payment has its own instance while it runs.
    expect(scope.getState($placementProgress)).toBe('Оплата: списываем');
    // Under the key of the restaurant.
    expect(scope.getState(bellaPayments.instances.$state)).toEqual({
      [BELLA]: { step: 'capturing' },
    });
    expect(scope.getState(Placements.instances.$ids)).toEqual([BELLA]);

    calls(captureFx)[0]!.answer();
    await allSettled(scope);

    expect(log).toEqual([
      'reserve:Панна Котта',
      'reserve:Салат Цезарь',
      'capture:payment-1',
      `confirm:${BELLA}`,
    ]);
    expect(scope.getState(Placements.instances.$ids)).toEqual([]);
    expect(scope.getState(bellaPayments.instances.$ids)).toEqual([]);
    expect(scope.getState(Orders.instances.$ids)).toEqual([]);
    expect(scope.getState($route)).toEqual({ name: 'restaurants' });
  });

  test('кухня отказала: зарезервированное освобождается, оплаты нет, заказ остаётся с причиной', async () => {
    const { scope, log, order, submit, calls, tick } = await placing([
      reserveFx,
    ]);

    await order(BELLA, 'Панна Котта');
    await order(BELLA, 'Салат Цезарь');
    await submit(BELLA);

    calls(reserveFx)[0]!.answer();
    await tick();
    // The rollback waits for every branch: the second dish is still on the way.
    calls(reserveFx)[1]!.answer(new Error('Нет в наличии: Салат Цезарь'));
    await allSettled(scope);

    expect(log).toEqual([
      'reserve:Панна Котта',
      'reserve:Салат Цезарь',
      'release:Панна Котта',
    ]);
    expect(orderOf(scope, BELLA)).toMatchObject({
      locked: false,
      error: 'Нет в наличии: Салат Цезарь',
    });
    expect(scope.getState(Placements.instances.$ids)).toEqual([]);
    expect(scope.getState($route)).toEqual({ name: 'menu', restaurant: BELLA });

    // The order stays: the kitchen has the dish again, and a retry is placed.
    await submit(BELLA);
    calls(reserveFx)[2]!.answer();
    calls(reserveFx)[3]!.answer();
    await allSettled(scope);

    expect(scope.getState(Orders.instances.$ids)).toEqual([]);
  });

  test('поздний резерв после отказа откатывается только у своего ресторана', async () => {
    const { scope, order, submit, calls, tick } = await placing([
      reserveFx,
      releaseFx,
    ]);
    await order(BELLA, 'Панна Котта');
    await order(BELLA, 'Салат Цезарь');
    await order(CAFE, 'Лимонный сорбет');
    await submit(BELLA);
    await submit(CAFE);

    calls(reserveFx)[0]!.answer(new Error('Нет в наличии'));
    await tick();
    expect(calls(releaseFx)).toHaveLength(0);
    calls(reserveFx)[1]!.answer();
    await tick();
    expect(scope.getState(Placements.instances.$state)).toEqual({
      [BELLA]: { dishes: 2, reserved: 1, step: 'rolling back' },
      [CAFE]: { dishes: 1, reserved: 0, step: 'reserving' },
    });

    calls(releaseFx)[0]!.answer();
    calls(reserveFx)[2]!.answer();
    await allSettled(scope);
    expect(orderOf(scope, BELLA)?.error).toBe('Нет в наличии');
    expect(scope.getState(Orders.instances.$ids)).toEqual([BELLA]);
    expect(scope.getState(Placements.instances.$ids)).toEqual([]);
  });

  test('сбой списания: оплата отменяет себя, оформление освобождает блюда', async () => {
    const { scope, log, order, submit, calls } = await placing([captureFx]);

    await order(CAFE, 'Лимонный сорбет');
    await submit(CAFE);

    expect(scope.getState($placementProgress)).toBe('Оплата: списываем');

    calls(captureFx)[0]!.answer(new Error('Карта отклонена'));
    await allSettled(scope);

    expect(log).toEqual([
      'reserve:Лимонный сорбет',
      'capture:payment-1',
      'void:payment-1',
      'release:Лимонный сорбет',
    ]);
    expect(orderOf(scope, CAFE)?.error).toBe('Карта отклонена');
    expect(scope.getState(cafePayments.instances.$ids)).toEqual([]);
  });

  test('сбой подтверждения: деньги возвращаются, блюда освобождаются — в обратном порядке', async () => {
    const { scope, log, order, submit, calls } = await placing([
      confirmOrderFx,
    ]);

    await order(CAFE, 'Лимонный сорбет');
    await submit(CAFE);

    calls(confirmOrderFx)[0]!.answer(new Error('Ресторан закрыт'));
    await allSettled(scope);

    expect(log).toEqual([
      'reserve:Лимонный сорбет',
      'capture:payment-1',
      `confirm:${CAFE}`,
      'refund:payment-1',
      'release:Лимонный сорбет',
    ]);
    expect(orderOf(scope, CAFE)?.error).toBe('Ресторан закрыт');
  });

  test('сбой возврата денег: блюда всё равно освобождаются, причина — исходная', async () => {
    const { scope, log, order, submit, calls } = await placing([
      confirmOrderFx,
      refundFx,
    ]);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

    await order(CAFE, 'Лимонный сорбет');
    await submit(CAFE);

    calls(confirmOrderFx)[0]!.answer(new Error('Ресторан закрыт'));
    await new Promise(resolve => setTimeout(resolve, 0));
    calls(refundFx)[0]!.answer(new Error('Банк недоступен'));
    await allSettled(scope);

    expect(log).toEqual([
      'reserve:Лимонный сорбет',
      'capture:payment-1',
      `confirm:${CAFE}`,
      'refund:payment-1',
      'release:Лимонный сорбет',
    ]);
    expect(orderOf(scope, CAFE)?.error).toBe('Ресторан закрыт');
    expect(errors).toHaveBeenCalledOnce();
    errors.mockRestore();
  });

  test('второе оформление того же ресторана в то же время — ошибка KeyTakenError', async () => {
    const { scope, calls, tick } = await placing([reserveFx]);
    const order = {
      restaurant: BELLA,
      dishes: [{ dish: 'Панна Котта', additives: [] }],
    };
    const failures: string[] = [];

    placeOrderFx.fail.watch(({ error }) =>
      failures.push(error instanceof Error ? error.name : String(error)),
    );
    void allSettled(placeOrderFx, { scope, params: { order, total: 1 } });
    await tick();
    void allSettled(placeOrderFx, { scope, params: { order, total: 1 } });
    await tick();

    expect(failures).toEqual(['KeyTakenError']);
    expect(scope.getState(Placements.instances.$ids)).toEqual([BELLA]);
    expect(calls(reserveFx)).toHaveLength(1);
  });

  test('пустой заказ и повторное нажатие не отправляются', async () => {
    const { scope, log, order, submit } = await placing([reserveFx]);

    await submit(CAFE);
    expect(log).toEqual([]);

    await order(BELLA, 'Панна Котта');
    await submit(BELLA);
    await submit(BELLA);

    expect(log).toEqual(['reserve:Панна Котта']);
    expect(scope.getState(Placements.instances.$ids)).toHaveLength(1);
  });

  test('пока заказ оформляется, он закрыт для изменений; чужой заказ — нет', async () => {
    const { scope, order, submit, calls, tick } = await placing([reserveFx]);

    await order(BELLA, 'Панна Котта');
    await submit(BELLA);

    // The dish of the same restaurant does not get into the order on its way.
    await order(BELLA, 'Брускетта с томатами');

    expect(scope.getState($isOrderLocked)).toBe(true);
    expect(orderOf(scope, BELLA)?.dishes.map(line => line.dish)).toEqual([
      'Панна Котта',
    ]);

    // Another restaurant is not affected.
    await order(CAFE, 'Лимонный сорбет');

    expect(scope.getState($isOrderLocked)).toBe(false);
    expect(orderOf(scope, CAFE)?.dishes).toHaveLength(1);

    // The order of the other restaurant is placed while the user looks at
    // this one: it goes away, the user stays where they are.
    calls(reserveFx)[0]!.answer();
    await tick();
    await tick();

    expect(scope.getState(Orders.instances.$ids)).toEqual([CAFE]);
    expect(scope.getState($route)).toEqual({ name: 'menu', restaurant: CAFE });
  });
});
