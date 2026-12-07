import { allSettled, fork } from 'effector';
import { describe, expect, test } from 'vitest';
import {
  $placed,
  checkEmailFx,
  order,
  type OrderResult,
  type OrderValues,
  placeOrderFx,
} from './index';

const stateOf = (scope: ReturnType<typeof fork>) =>
  scope.getState(order.model.$instances).default ?? order.initialState;

const answering = (result: OrderResult, emailError: string | null = null) => {
  const sent: OrderValues[] = [];
  const scope = fork({
    handlers: [
      [checkEmailFx, () => emailError],
      [
        placeOrderFx,
        (values: OrderValues) => {
          sent.push(values);

          return result;
        },
      ],
    ],
  });

  return { scope, sent };
};

async function fill(scope: ReturnType<typeof fork>, email: string) {
  await allSettled(order.change, {
    scope,
    params: { field: 'customer', value: 'Ann' },
  });
  await allSettled(order.change, {
    scope,
    params: { field: 'email', value: email },
  });
  await allSettled(order.lists.items.append, {
    scope,
    params: { values: { title: 'Tea', qty: 2 } },
  });
}

describe('order form model', () => {
  test('an invalid form is not sent', async () => {
    const { scope, sent } = answering({ emailError: null });

    await allSettled(order.lists.items.append, { scope, params: {} });
    await allSettled(order.submit, { scope, params: {} });

    expect(sent).toEqual([]);
    expect(stateOf(scope).errors).toEqual({
      customer: 'Enter a name',
      email: 'Enter an email',
    });
    expect(stateOf(scope).lists.items.rows.r1?.errors).toEqual({
      title: 'Name the item',
    });
  });

  test('a valid form is sent, remembered and reset', async () => {
    const { scope, sent } = answering({ emailError: null });

    await fill(scope, 'ann@example.com');
    await allSettled(order.submit, { scope, params: {} });

    const values = {
      customer: 'Ann',
      email: 'ann@example.com',
      comment: '',
      items: [{ title: 'Tea', qty: 2 }],
    };

    expect(sent).toEqual([values]);
    expect(scope.getState($placed)).toEqual(values);
    // the form is back to its initial values, without rows
    expect(order.getValues(stateOf(scope))).toEqual(
      order.getValues(order.initialState),
    );
    expect(order.isDirty(stateOf(scope))).toBe(false);
  });

  test('a server error lands in the field and the form keeps its values', async () => {
    const { scope } = answering({ emailError: 'Already has an order' });

    await fill(scope, 'blocked@example.com');
    await allSettled(order.submit, { scope, params: {} });

    expect(stateOf(scope).errors).toEqual({ email: 'Already has an order' });
    expect(stateOf(scope).values.customer).toBe('Ann');
    expect(scope.getState($placed)).toBeNull();

    // the error is cleared when the field changes
    await allSettled(order.change, {
      scope,
      params: { field: 'email', value: 'free@example.com' },
    });
    expect(stateOf(scope).errors).toEqual({});
  });

  test('the address is checked on the server before the order is sent', async () => {
    const { scope, sent } = answering({ emailError: null }, 'Already taken');

    await fill(scope, 'taken@example.com');
    await allSettled(order.submit, { scope, params: {} });

    expect(stateOf(scope).errors).toEqual({ email: 'Already taken' });
    expect(sent).toEqual([]);

    // another address is checked again and the order goes through
    const free = answering({ emailError: null });

    await fill(free.scope, 'free@example.com');
    await allSettled(order.submit, { scope: free.scope, params: {} });

    expect(free.sent).toHaveLength(1);
  });
});

describe('sending twice', () => {
  test('a second submit while the order is on its way is not sent', async () => {
    const sent: OrderValues[] = [];
    let answer!: (result: OrderResult) => void;
    const scope = fork({
      handlers: [
        [checkEmailFx, () => null],
        [
          placeOrderFx,
          (values: OrderValues) =>
            new Promise<OrderResult>(resolve => {
              sent.push(values);
              answer = resolve;
            }),
        ],
      ],
    });
    const tick = () => new Promise(resolve => setTimeout(resolve, 0));

    await fill(scope, 'ann@example.com');
    void allSettled(order.submit, { scope, params: {} });
    await tick();
    void allSettled(order.submit, { scope, params: {} });
    await tick();

    expect(sent).toHaveLength(1);

    answer({ emailError: null });
    await allSettled(scope);
    expect(scope.getState($placed)).not.toBeNull();
  });
});
