/** @vitest-environment jsdom */

import { act, cleanup, render, screen } from '@testing-library/react';
import { allSettled, createWatch, fork, serialize } from 'effector';
import { Provider } from 'effector-react';
import { afterEach, describe, expect, expectTypeOf, test } from 'vitest';
import { z } from 'zod';

import {
  DEFAULT_FORM_ID,
  type FieldsOf,
  form,
  group,
  type OutputOf,
  required,
  type ValuesOf,
} from '../lib';
import { useField, useForm, useFormValues } from '../lib/react';

afterEach(cleanup);

let counter = 0;
const uniq = (name: string) => `groups-${name}-${counter++}`;

function setup(validateOn: 'submit' | 'change' = 'submit') {
  const order = form({
    name: uniq('order'),
    initial: {
      customer: '',
      address: group({
        city: '',
        zip: '',
        geo: group({ lat: 0, lng: 0 }),
      }),
      // Объект без пометки — одно значение поля.
      range: { from: 1, to: 2 },
    },
    validate: {
      customer: required('Enter a name'),
      'address.city': required('Enter a city'),
      'address.zip': (value, values) =>
        values.address.city === 'Moscow' && value.length !== 6
          ? 'Six digits'
          : null,
    },
    lists: { items: { initial: { title: '' } } },
    validateOn,
  });
  const scope = fork();
  const stateOf = () =>
    scope.getState(order.model.$instances)[DEFAULT_FORM_ID] ??
    order.initialState;

  return { order, scope, stateOf };
}

describe('группы полей', () => {
  test('значения вложены, поля в состоянии названы путями', () => {
    const { order, stateOf } = setup();

    expect(order.getValues(stateOf())).toEqual({
      customer: '',
      address: { city: '', zip: '', geo: { lat: 0, lng: 0 } },
      range: { from: 1, to: 2 },
      items: [],
    });
    expect(stateOf().values).toEqual({
      customer: '',
      'address.city': '',
      'address.zip': '',
      'address.geo.lat': 0,
      'address.geo.lng': 0,
      range: { from: 1, to: 2 },
    });
  });

  test('change, blur и ошибки работают по пути поля', async () => {
    const { order, scope, stateOf } = setup('change');

    await allSettled(order.change, {
      scope,
      params: { field: 'address.city', value: 'Moscow' },
    });
    await allSettled(order.change, {
      scope,
      params: { field: 'address.zip', value: '101' },
    });
    await allSettled(order.blur, {
      scope,
      params: { field: 'address.geo.lat' },
    });

    expect(stateOf().errors).toEqual({ 'address.zip': 'Six digits' });
    expect(stateOf().touched).toEqual({ 'address.geo.lat': true });
    expect(order.getValues(stateOf()).address).toEqual({
      city: 'Moscow',
      zip: '101',
      geo: { lat: 0, lng: 0 },
    });
    expect(order.isDirty(stateOf())).toBe(true);

    // Правило читает соседнее поле группы: смена города снимает ошибку индекса.
    await allSettled(order.change, {
      scope,
      params: { field: 'address.city', value: 'Tver' },
    });
    expect(stateOf().errors).toEqual({});
  });

  test('submit: ошибки полей группы; submitted несёт вложенные значения', async () => {
    const { order, scope, stateOf } = setup();
    const submitted: unknown[] = [];
    createWatch({
      unit: order.submitted,
      scope,
      fn: ({ values }) => submitted.push(values),
    });

    await allSettled(order.submit, { scope, params: {} });
    expect(stateOf().errors).toEqual({
      customer: 'Enter a name',
      'address.city': 'Enter a city',
    });

    await allSettled(order.change, {
      scope,
      params: { field: 'customer', value: 'Ann' },
    });
    await allSettled(order.change, {
      scope,
      params: { field: 'address.city', value: 'Tver' },
    });
    await allSettled(order.submit, { scope, params: {} });

    expect(submitted).toEqual([
      {
        customer: 'Ann',
        address: { city: 'Tver', zip: '', geo: { lat: 0, lng: 0 } },
        range: { from: 1, to: 2 },
        items: [],
      },
    ]);
  });

  test('reset принимает вложенные значения, в том числе часть группы', async () => {
    const { order, scope, stateOf } = setup();

    await allSettled(order.reset, {
      scope,
      params: {
        values: {
          customer: 'Ann',
          address: { zip: '101000', geo: { lat: 55 } },
        },
      },
    });

    expect(order.getValues(stateOf())).toMatchObject({
      customer: 'Ann',
      address: { city: '', zip: '101000', geo: { lat: 55, lng: 0 } },
    });
    expect(order.isDirty(stateOf())).toBe(false);

    await allSettled(order.change, {
      scope,
      params: { field: 'address.zip', value: '1' },
    });
    await allSettled(order.reset, { scope, params: {} });

    expect(order.getValues(stateOf()).address.zip).toBe('101000');
  });

  test('setErrors ставит ошибку по пути; она снимается при изменении поля', async () => {
    const { order, scope, stateOf } = setup();

    await allSettled(order.setErrors, {
      scope,
      params: { errors: { 'address.zip': 'No delivery here' } },
    });
    expect(stateOf().errors).toEqual({ 'address.zip': 'No delivery here' });

    await allSettled(order.change, {
      scope,
      params: { field: 'address.zip', value: '2' },
    });
    expect(stateOf().errors).toEqual({});
  });

  test('объект без group остаётся одним значением', async () => {
    const { order, scope, stateOf } = setup();

    await allSettled(order.change, {
      scope,
      params: { field: 'range', value: { from: 5, to: 9 } },
    });

    expect(order.getValues(stateOf()).range).toEqual({ from: 5, to: 9 });
  });

  test('схема формы: замечание по пути попадает в поле группы, output вложен', async () => {
    const profile = form({
      name: uniq('profile'),
      initial: { name: '', address: group({ city: '', zip: '' }) },
      schema: z.object({
        name: z.string().trim().min(1, 'Enter a name'),
        address: z.object({
          city: z.string().min(1, 'Enter a city'),
          zip: z.coerce.number('Digits only'),
        }),
      }),
    });
    const scope = fork();
    const outputs: OutputOf<typeof profile>[] = [];
    createWatch({
      unit: profile.submitted,
      scope,
      fn: ({ output }) => outputs.push(output),
    });

    await allSettled(profile.reset, {
      scope,
      params: { values: { name: ' Ann ', address: { zip: 'abc' } } },
    });
    await allSettled(profile.submit, { scope, params: {} });

    expect(
      scope.getState(profile.model.$instances)[DEFAULT_FORM_ID]?.errors,
    ).toEqual({ 'address.city': 'Enter a city', 'address.zip': 'Digits only' });

    await allSettled(profile.change, {
      scope,
      params: { field: 'address.city', value: 'Tver' },
    });
    await allSettled(profile.change, {
      scope,
      params: { field: 'address.zip', value: '170000' },
    });
    await allSettled(profile.submit, { scope, params: {} });

    expect(outputs).toEqual([
      { name: 'Ann', address: { city: 'Tver', zip: 170000 } },
    ]);
  });

  test('асинхронное правило поля группы', async () => {
    const delivery = form({
      name: uniq('delivery'),
      initial: { address: group({ zip: '' }) },
      validateAsync: {
        'address.zip': async value => (value === '000000' ? 'Unknown' : null),
      },
      validateOn: 'change',
    });
    const scope = fork();

    await allSettled(delivery.change, {
      scope,
      params: { field: 'address.zip', value: '000000' },
    });

    expect(
      scope.getState(delivery.model.$instances)[DEFAULT_FORM_ID]?.errors,
    ).toEqual({ 'address.zip': 'Unknown' });
  });

  test('состояние сериализуется и поднимается в другом scope', async () => {
    const { order, scope } = setup();

    await allSettled(order.change, {
      scope,
      params: { field: 'address.city', value: 'Tver' },
    });

    const restored = fork({ values: serialize(scope) });

    expect(
      order.getValues(
        restored.getState(order.model.$instances)[DEFAULT_FORM_ID]!,
      ).address.city,
    ).toBe('Tver');
  });

  test('список с именем группы запрещён', () => {
    expect(() =>
      form({
        name: uniq('clash'),
        initial: { address: group({ city: '' }) },
        lists: { address: { initial: { title: '' } } },
      }),
    ).toThrow(/same name as a field/);
  });
});

describe('типы', () => {
  test('поля названы путями, значения вложены', () => {
    const { order } = setup();

    expectTypeOf<ValuesOf<typeof order>['address']>().toEqualTypeOf<{
      city: string;
      zip: string;
      geo: { lat: number; lng: number };
    }>();
    expectTypeOf<
      keyof FieldsOf<{
        customer: string;
        address: ReturnType<
          typeof group<{
            city: string;
            geo: ReturnType<typeof group<{ lat: number }>>;
          }>
        >;
      }>
    >().toEqualTypeOf<'customer' | 'address.city' | 'address.geo.lat'>();

    // @ts-expect-error такого поля нет
    order.change({ field: 'address.street', value: '' });
    // @ts-expect-error группа — не поле
    order.change({ field: 'address', value: {} });
    // @ts-expect-error значение другого типа
    order.change({ field: 'address.geo.lat', value: '55' });
  });

  test('форма без групп типизирована как раньше', () => {
    const plain = form({ name: uniq('plain'), initial: { title: '', n: 1 } });

    expectTypeOf<FieldsOf<{ title: string; n: number }>>().toEqualTypeOf<{
      title: string;
      n: number;
    }>();
    expectTypeOf(plain.initialState.values).toEqualTypeOf<{
      title: string;
      n: number;
    }>();
  });
});

describe('React', () => {
  test('useField по пути: подписка только на своё поле', async () => {
    const { order, scope } = setup('change');
    let cityRenders = 0;

    function City() {
      cityRenders += 1;
      const city = useField(order, 'address.city');

      return (
        <output aria-label="city">{`${city.value}|${city.error ?? ''}`}</output>
      );
    }
    function Rest() {
      const lat = useField(order, 'address.geo.lat');
      const values = useFormValues(order);
      const { isDirty } = useForm(order);

      return (
        <output aria-label="rest">
          {`${lat.value}|${values.address.zip}|${isDirty}`}
        </output>
      );
    }
    render(
      <Provider value={scope}>
        <City />
        <Rest />
      </Provider>,
    );
    const before = cityRenders;

    await act(() =>
      allSettled(order.change, {
        scope,
        params: { field: 'address.zip', value: '101000' },
      }),
    );
    await act(() =>
      allSettled(order.change, {
        scope,
        params: { field: 'address.geo.lat', value: 55 },
      }),
    );

    expect(screen.getByLabelText('rest').textContent).toBe('55|101000|true');
    expect(cityRenders).toBe(before);

    await act(() =>
      allSettled(order.change, {
        scope,
        params: { field: 'address.city', value: 'Tver' },
      }),
    );
    expect(screen.getByLabelText('city').textContent).toBe('Tver|');
  });
});
