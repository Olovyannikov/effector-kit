import { allSettled, fork, type Scope } from 'effector';
import { describe, expect, test } from 'vitest';
import {
  $route,
  calculateTotal,
  orderModel,
  orderSubmitted,
  restaurants,
  submitOrderFx,
} from './index';

const [napoli, umami] = restaurants;
const [margherita, diavola] = napoli!.dishes;

async function createOrder(scope: Scope, restaurant: string) {
  await allSettled(orderModel.create, {
    scope,
    params: { id: restaurant, data: { restaurant } },
  });
}

function lines(scope: Scope, restaurant: string) {
  const order = scope.getState(orderModel.$instances)[restaurant] as any;
  const children = Object.values(order?.['~children'] ?? {})[0] ?? {};

  return Object.values(children as Record<string, any>).map(line => ({
    name: line.name as string,
    price: line.price as number,
    amount: line.amount as number,
  }));
}

describe('food order model', () => {
  test('adds a dish once and keeps orders of restaurants isolated', async () => {
    const scope = fork();

    await createOrder(scope, napoli!.id);
    await createOrder(scope, umami!.id);

    const addToNapoli = orderModel.lens.ids(napoli!.id).dishAdded.target();
    const addToUmami = orderModel.lens.ids(umami!.id).dishAdded.target();

    await allSettled(addToNapoli, { scope, params: margherita! });
    await allSettled(addToNapoli, { scope, params: margherita! });
    await allSettled(addToNapoli, { scope, params: diavola! });
    await allSettled(addToUmami, { scope, params: umami!.dishes[0]! });

    expect(lines(scope, napoli!.id).map(line => line.name)).toEqual([
      'Margherita',
      'Diavola',
    ]);
    expect(lines(scope, umami!.id).map(line => line.name)).toEqual([
      'Tonkotsu',
    ]);
  });

  test('changes amount of a line and calculates the total', async () => {
    const scope = fork();

    await createOrder(scope, napoli!.id);
    await allSettled(orderModel.lens.ids(napoli!.id).dishAdded.target(), {
      scope,
      params: margherita!,
    });
    await allSettled(orderModel.lens.ids(napoli!.id).dishAdded.target(), {
      scope,
      params: diavola!,
    });
    await allSettled(
      orderModel.lens.ids(napoli!.id).lines.first().increased.target(),
      { scope },
    );

    expect(lines(scope, napoli!.id).map(line => line.amount)).toEqual([2, 1]);
    expect(calculateTotal(lines(scope, napoli!.id))).toBe(30);
  });

  test('placing an order deletes it and opens the confirmation', async () => {
    const scope = fork({ handlers: [[submitOrderFx, (id: string) => id]] });

    await createOrder(scope, napoli!.id);
    await createOrder(scope, umami!.id);
    await allSettled(orderSubmitted, { scope, params: napoli!.id });

    expect(Object.keys(scope.getState(orderModel.$instances))).toEqual([
      umami!.id,
    ]);
    expect(scope.getState($route)).toEqual({
      name: 'done',
      restaurant: napoli!.id,
    });
  });
});
