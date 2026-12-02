import { allSettled, fork } from 'effector';
import { describe, expect, test } from 'vitest';
import {
  $route,
  calculateTotal,
  dishAdded,
  lineId,
  orderLines,
  OrderLines,
  Orders,
  orderSubmitted,
  restaurantOpened,
  restaurants,
  submitOrderFx,
} from './index';

const [napoli, umami] = restaurants;
const [margherita, diavola] = napoli!.dishes;

describe('food order model', () => {
  test('adds a dish once and keeps orders of restaurants isolated', async () => {
    const scope = fork();

    await allSettled(restaurantOpened, { scope, params: napoli!.id });
    await allSettled(restaurantOpened, { scope, params: umami!.id });

    for (const dish of [margherita!, margherita!, diavola!]) {
      await allSettled(dishAdded, {
        scope,
        params: { restaurant: napoli!.id, dish },
      });
    }
    await allSettled(dishAdded, {
      scope,
      params: { restaurant: umami!.id, dish: umami!.dishes[0]! },
    });

    expect(scope.getState(orderLines.$idsByParent)).toEqual({
      napoli: ['napoli:margherita', 'napoli:diavola'],
      umami: ['umami:tonkotsu'],
    });
  });

  test('reopening a restaurant keeps its order', async () => {
    const scope = fork();

    await allSettled(restaurantOpened, { scope, params: napoli!.id });
    await allSettled(dishAdded, {
      scope,
      params: { restaurant: napoli!.id, dish: margherita! },
    });
    await allSettled(OrderLines.events.increased, {
      scope,
      params: { id: lineId(napoli!.id, margherita!.id) },
    });
    await allSettled(restaurantOpened, { scope, params: napoli!.id });

    const lines = Object.values(scope.getState(OrderLines.$instances));

    expect(lines).toMatchObject([{ name: 'Margherita', amount: 2 }]);
    expect(calculateTotal(lines)).toBe(18);
  });

  test('placing an order deletes it with its lines and opens the confirmation', async () => {
    const scope = fork({ handlers: [[submitOrderFx, (id: string) => id]] });

    await allSettled(restaurantOpened, { scope, params: napoli!.id });
    await allSettled(restaurantOpened, { scope, params: umami!.id });
    await allSettled(dishAdded, {
      scope,
      params: { restaurant: napoli!.id, dish: margherita! },
    });
    await allSettled(orderSubmitted, { scope, params: napoli!.id });

    expect(Object.keys(scope.getState(Orders.$instances))).toEqual([umami!.id]);
    expect(scope.getState(OrderLines.$instances)).toEqual({});
    expect(scope.getState($route)).toEqual({
      name: 'done',
      restaurant: napoli!.id,
    });
  });
});
