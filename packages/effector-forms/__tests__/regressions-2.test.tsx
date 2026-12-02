/** @vitest-environment jsdom */

// Регрессионные тесты второго ревью (0.2.0): названия описывают ошибку до исправления.

import { cleanup, renderHook } from '@testing-library/react';
import { allSettled, fork, type Scope, type Store } from 'effector';
import { Provider } from 'effector-react';
import type { PropsWithChildren } from 'react';
import { afterEach, describe, expect, expectTypeOf, test } from 'vitest';

import {
  DEFAULT_FORM_ID,
  form,
  required,
  type StandardSchema,
  type ValuesOf,
} from '../lib';
import { useField } from '../lib/react';

let counter = 0;
const uniq = (name: string) => `review2-${name}-${counter++}`;

const stateOf = <State,>(
  scope: Scope,
  target: {
    model: { $instances: Store<Record<string, State>> };
    initialState: State;
  },
  id = DEFAULT_FORM_ID,
): State => scope.getState(target.model.$instances)[id] ?? target.initialState;

const wrapperFor =
  (scope: Scope) =>
  ({ children }: PropsWithChildren) => (
    <Provider value={scope}>{children}</Provider>
  );

afterEach(cleanup);

describe('ревью 0.2.0', () => {
  test('P1 схема-функция (как у arktype) в правиле поля', async () => {
    // У arktype тип — вызываемая функция со свойством `~standard`.
    const callable = Object.assign((value: unknown) => value, {
      '~standard': {
        version: 1 as const,
        vendor: 'arktype-like',
        validate: (value: unknown) =>
          typeof value === 'string' && value.length >= 3
            ? { value }
            : { issues: [{ message: 'At least 3 characters' }] },
      },
    }) as unknown as StandardSchema;
    const signup = form({
      name: uniq('signup'),
      initial: { nick: 'hello' },
      validate: { nick: callable },
    });
    const scope = fork();

    await allSettled(signup.submit, { scope, params: {} });

    expect(stateOf(scope, signup).errors).toEqual({});
  });

  test('P2 режим change: поле вернули к начальному значению — оно перестаёт перепроверяться', async () => {
    const signup = form({
      name: uniq('signup'),
      initial: { password: '', repeat: '' },
      validate: {
        repeat: (value, values) =>
          value === values.password ? null : 'Passwords differ',
      },
      validateOn: 'change',
    });
    const scope = fork();

    await allSettled(signup.change, {
      scope,
      params: { field: 'repeat', value: 'a' },
    });
    await allSettled(signup.change, {
      scope,
      params: { field: 'repeat', value: '' },
    });
    await allSettled(signup.change, {
      scope,
      params: { field: 'password', value: 'secret' },
    });

    expect(stateOf(scope, signup).errors).toEqual({
      repeat: 'Passwords differ',
    });
  });

  test('P3 ручная ошибка: изменение ДРУГОГО поля заменяет её ошибкой правила (submit, до отправки)', async () => {
    const order = form({
      name: uniq('order'),
      initial: { customer: '', comment: '' },
      validate: { customer: required('Enter a name') },
    });
    const scope = fork();

    await allSettled(order.setErrors, {
      scope,
      params: { errors: { customer: 'Blocked by server' } },
    });
    await allSettled(order.change, {
      scope,
      params: { field: 'comment', value: 'x' },
    });

    expect(stateOf(scope, order).errors).toEqual({
      customer: 'Blocked by server',
    });
  });

  test('P4 список с именем ключа Object.prototype', () => {
    expect(() =>
      form({
        name: uniq('proto'),
        initial: { customer: '' },
        lists: { constructor: { initial: { title: '' } } },
      }),
    ).not.toThrow();
  });

  test('P4b поле с именем ключа Object.prototype: useField().error', () => {
    const odd = form({
      name: uniq('proto-field'),
      initial: { toString: '' },
    });
    const scope = fork();
    const { result } = renderHook(() => useField(odd, 'toString'), {
      wrapper: wrapperFor(scope),
    });

    expect(result.current.error).toBe(undefined);
  });

  test('P5 validate() без изменений возвращает тот же объект состояния', async () => {
    const order = form({
      name: uniq('order'),
      initial: { customer: '' },
      validate: { customer: required('Enter a name') },
      lists: { items: { initial: { title: '' } } },
    });
    const scope = fork();

    await allSettled(order.validate, { scope, params: {} });
    const before = stateOf(scope, order);

    await allSettled(order.validate, { scope, params: {} });

    expect(stateOf(scope, order)).toBe(before);
  });

  test('P6 reset() после reset({ values }) возвращает к загруженным значениям', async () => {
    const order = form({ name: uniq('order'), initial: { customer: '' } });
    const scope = fork();

    await allSettled(order.reset, {
      scope,
      params: { values: { customer: 'Ann' } },
    });
    await allSettled(order.change, {
      scope,
      params: { field: 'customer', value: 'Bob' },
    });
    await allSettled(order.reset, { scope, params: {} });

    expect(stateOf(scope, order).values.customer).toBe('Ann');
  });

  test('P8 NaN в начальном значении: нетронутая форма считается dirty', () => {
    const order = form({ name: uniq('order'), initial: { qty: Number.NaN } });

    expect(order.isDirty(order.initialState)).toBe(false);
  });

  test('P8b повторная запись NaN не должна менять состояние', async () => {
    const order = form({ name: uniq('order'), initial: { qty: 1 } });
    const scope = fork();

    await allSettled(order.change, {
      scope,
      params: { field: 'qty', value: Number.NaN },
    });
    const before = stateOf(scope, order);

    await allSettled(order.change, {
      scope,
      params: { field: 'qty', value: Number.NaN },
    });

    expect(stateOf(scope, order)).toBe(before);
  });
});

describe('types', () => {
  test('T2 списки, описанные через interface, принимаются при явных generic-параметрах', () => {
    interface Item {
      title: string;
      qty: number;
    }
    interface OrderValues {
      customer: string;
    }
    interface OrderLists {
      items: Item;
    }

    const explicit = form<OrderValues, OrderLists>({
      name: uniq('typed'),
      initial: { customer: '' },
      lists: { items: { initial: { title: '', qty: 1 } } },
    });

    expectTypeOf<ValuesOf<typeof explicit>>().toEqualTypeOf<
      OrderValues & { items: Item[] }
    >();

    expect(true).toBe(true);
  });
});
