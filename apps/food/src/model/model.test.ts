import { allSettled, fork, type Scope } from 'effector';
import { describe, expect, test } from 'vitest';
import { restaurants } from '../api/mocks';
import type { Restaurant } from '../types';
import {
  $categories,
  $currentDishTotalPrice,
  $draftAdditives,
  $isInOrder,
  $missingAdditives,
  $route,
  additiveAdded,
  additiveRemoved,
  appStarted,
  categorySelected,
  dishAddedToOrder,
  Dishes,
  dishes,
  DishOrders,
  dishOrders,
  dishOpened,
  loadRestaurantsFx,
  orderedDishes,
  Orders,
  orderSubmitted,
  orderTotals,
  restaurantOpened,
  Restaurants,
  submitOrderFx,
  visibleRestaurants,
} from './index';

const CAFE = 'Кафе у дома';
const BELLA = 'La Bella Vita';

async function start(response: Restaurant[] = restaurants) {
  const answer = { restaurants: response };
  const scope = fork({
    handlers: [
      [loadRestaurantsFx, () => answer.restaurants],
      [submitOrderFx, (restaurant: string) => restaurant],
    ],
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

// The rows of an order: the computed values of its dishes, in their order.
const rowsOf = (scope: Scope, restaurant: string) =>
  (scope.getState(dishOrders.$idsByParent)[restaurant] ?? []).flatMap(id => {
    const row = scope.getState(orderedDishes.$instances)[id];

    return row ? [row] : [];
  });

const add = (scope: Scope, additive: string, choice = additive) =>
  allSettled(additiveAdded, { scope, params: { additive, choice } });

describe('меню с бэкенда', () => {
  test('вложенный ответ раскладывается на рестораны и их блюда', async () => {
    const { scope } = await start();

    expect(scope.getState(Restaurants.$ids)).toEqual([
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
    expect(scope.getState(Dishes.$instances)[`${CAFE}/Латте`]?.price).toBe(900);
  });

  test('фильтр по категории', async () => {
    const { scope } = await start();

    expect(scope.getState($categories)).toEqual([
      'european',
      'italian',
      'healthy',
      'vegetarian',
    ]);

    await allSettled(categorySelected, { scope, params: 'vegetarian' });
    expect(scope.getState(visibleRestaurants.$ids)).toEqual(['Green & Fit']);

    await allSettled(categorySelected, { scope, params: null });
    expect(scope.getState(visibleRestaurants.$ids)).toHaveLength(3);
  });

  test('повторная загрузка сохраняет заказ; блюдо, пропавшее из меню, уходит из заказа', async () => {
    const { scope, answer } = await start();
    await open(scope, BELLA, 'Панна Котта');
    await allSettled(dishAddedToOrder, { scope });
    await allSettled(dishOpened, { scope, params: 'Салат Цезарь' });
    await allSettled(dishAddedToOrder, { scope });
    const before = scope.getState(Restaurants.$instances)[CAFE];

    answer.restaurants = restaurants.map(restaurant =>
      restaurant.name === BELLA
        ? {
            ...restaurant,
            dishes: restaurant.dishes.filter(
              dish => dish.name !== 'Панна Котта',
            ),
          }
        : restaurant,
    );
    await allSettled(appStarted, { scope });

    expect(scope.getState(Restaurants.$instances)[CAFE]).toBe(before);
    expect(rowsOf(scope, BELLA)?.map(row => row.dish)).toEqual([
      'Салат Цезарь',
    ]);
  });
});

describe('добавки блюда', () => {
  test('добавку «много» можно брать несколько раз и убирать по одной', async () => {
    const { scope } = await start();
    await open(scope, CAFE, 'Латте');

    await add(scope, 'Сахар');
    await add(scope, 'Сахар');
    expect(scope.getState($draftAdditives)).toEqual([
      { additive: 'Сахар', choice: 'Сахар', amount: 2 },
    ]);
    expect(scope.getState($currentDishTotalPrice)).toBe(1000);

    await allSettled(additiveRemoved, { scope, params: 'Сахар' });
    expect(scope.getState($draftAdditives)[0]?.amount).toBe(1);

    await allSettled(additiveRemoved, { scope, params: 'Сахар' });
    expect(scope.getState($draftAdditives)).toEqual([]);
  });

  test('в группе выбран один вариант: другой заменяет его', async () => {
    const { scope } = await start();
    await open(scope, CAFE, 'Латте');

    await add(scope, 'Сироп', 'Ванильный сироп');
    await add(scope, 'Сироп', 'Ореховый сироп');

    expect(scope.getState($draftAdditives)).toEqual([
      { additive: 'Сироп', choice: 'Ореховый сироп', amount: 1 },
    ]);
  });

  test('без обязательной добавки блюдо в заказ не попадает', async () => {
    const { scope } = await start();
    await open(scope, CAFE, 'Латте');

    expect(scope.getState($missingAdditives)).toEqual(['Зёрна']);
    await allSettled(dishAddedToOrder, { scope });
    expect(scope.getState(DishOrders.$ids)).toEqual([]);
    expect(scope.getState($route).name).toBe('dish');

    await add(scope, 'Зёрна', 'Индонезийский кофе');
    expect(scope.getState($missingAdditives)).toEqual([]);
    await allSettled(dishAddedToOrder, { scope });

    expect(scope.getState($route)).toEqual({ name: 'menu', restaurant: CAFE });
    expect(scope.getState($draftAdditives)).toEqual([]);
    expect(scope.getState(orderTotals.$instances)[CAFE]).toBe(1050);
  });
});

describe('заказ', () => {
  async function withLatte() {
    const context = await start();
    const { scope } = context;

    await open(scope, CAFE, 'Латте');
    await add(scope, 'Сахар');
    await add(scope, 'Сахар');
    await add(scope, 'Зёрна', 'Индонезийский кофе');
    await allSettled(dishAddedToOrder, { scope });

    return context;
  }

  test('строки заказа: цены из меню, количество — только у добавок «много»', async () => {
    const { scope } = await withLatte();

    expect(rowsOf(scope, CAFE)).toEqual([
      {
        id: `${CAFE}/Латте`,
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
  });

  test('блюдо из заказа открывается с выбранными добавками и обновляется, а не дублируется', async () => {
    const { scope } = await withLatte();

    await allSettled(dishOpened, { scope, params: 'Латте' });
    expect(scope.getState($isInOrder)).toBe(true);
    expect(scope.getState($draftAdditives)).toHaveLength(2);

    await allSettled(additiveRemoved, { scope, params: 'Сахар' });
    await allSettled(dishAddedToOrder, { scope });

    expect(scope.getState(DishOrders.$ids)).toEqual([`${CAFE}/Латте`]);
    expect(scope.getState(orderTotals.$instances)[CAFE]).toBe(1100);
  });

  test('у каждого ресторана свой заказ', async () => {
    const { scope } = await withLatte();

    await open(scope, BELLA, 'Панна Котта');
    await allSettled(dishAddedToOrder, { scope });

    expect(Object.keys(scope.getState(orderTotals.$instances))).toEqual([
      CAFE,
      BELLA,
    ]);
    expect(scope.getState(orderTotals.$instances)[CAFE]).toBe(1150);
  });

  test('оформление удаляет заказ вместе с блюдами и возвращает к ресторанам', async () => {
    const { scope } = await withLatte();
    await open(scope, BELLA, 'Панна Котта');
    await allSettled(dishAddedToOrder, { scope });
    await open(scope, CAFE);

    await allSettled(orderSubmitted, { scope });

    expect(scope.getState(Orders.$ids)).toEqual([BELLA]);
    expect(scope.getState(DishOrders.$ids)).toEqual([`${BELLA}/Панна Котта`]);
    expect(scope.getState($route)).toEqual({ name: 'restaurants' });
  });
});
