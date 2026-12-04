/** @vitest-environment jsdom */

import { act, cleanup, render, screen } from '@testing-library/react';
import { allSettled, createWatch, fork } from 'effector';
import { Provider } from 'effector-react';
import { afterEach, describe, expect, expectTypeOf, test } from 'vitest';

import {
  DEFAULT_FORM_ID,
  type FieldsOf,
  form,
  required,
  type ValuesOf,
  variants,
} from '../lib';
import { useListField } from '../lib/react';

afterEach(cleanup);

let counter = 0;
const uniq = (name: string) => `variants-${name}-${counter++}`;

type Citizenship = 'kz' | 'uz';

const documentVariants = () =>
  variants('type', {
    passport: { number: '' },
    foreign: { number: '', citizenship: null as Citizenship | null },
    military: {
      number: '',
      startDate: null as string | null,
      notServed: false,
    },
  });

function setup(validateOn: 'submit' | 'change' = 'submit') {
  const order = form({
    name: uniq('order'),
    initial: { contact: '', billing: documentVariants() },
    validate: {
      'billing.number': required('Enter the number'),
      'billing.citizenship': required('Choose a citizenship'),
    },
    lists: {
      passengers: {
        initial: { name: '', document: documentVariants() },
        validate: {
          'document.number': required('Enter the number'),
          'document.citizenship': required('Choose a citizenship'),
          'document.startDate': (value, row) =>
            row.document.type === 'military' &&
            !row.document.notServed &&
            value === null
              ? 'Enter the date'
              : null,
        },
      },
    },
    validateOn,
  });
  const scope = fork();
  const stateOf = () =>
    scope.getState(order.model.$instances)[DEFAULT_FORM_ID] ??
    order.initialState;
  const change = (
    params: Parameters<typeof order.lists.passengers.change>[0],
  ) => allSettled(order.lists.passengers.change, { scope, params });
  const append = (
    values: Parameters<typeof order.lists.passengers.append>[0] = {},
  ) => allSettled(order.lists.passengers.append, { scope, params: values });
  const row = (id = 'r1') => stateOf().lists.passengers.rows[id]!;

  return { order, scope, stateOf, change, append, row };
}

describe('варианты группы', () => {
  test('в значениях лежит только текущий вариант; начальный — первый из описанных', async () => {
    const { order, stateOf, append, row } = setup();
    await append();

    expect(row().values).toEqual({
      name: '',
      'document.type': 'passport',
      'document.number': '',
    });
    expect(order.getValues(stateOf())).toEqual({
      contact: '',
      billing: { type: 'passport', number: '' },
      passengers: [{ name: '', document: { type: 'passport', number: '' } }],
    });
  });

  test('смена переключателя начинает группу заново с полями нового варианта', async () => {
    const { append, change, row } = setup();
    await append();
    await change({ row: 'r1', field: 'document.number', value: '4510' });
    await change({ row: 'r1', field: 'name', value: 'Ann' });

    await change({ row: 'r1', field: 'document.type', value: 'military' });

    expect(row().values).toEqual({
      name: 'Ann',
      'document.type': 'military',
      'document.number': '',
      'document.startDate': null,
      'document.notServed': false,
    });
  });

  test('запись в поле, которого нет в текущем варианте, и неизвестный вариант ничего не меняют', async () => {
    const { append, change, row } = setup();
    await append();
    const before = row();

    await change({ row: 'r1', field: 'document.citizenship', value: 'kz' });
    await change({
      row: 'r1',
      field: 'document.type',
      // @ts-expect-error такого варианта нет
      value: 'driver-licence',
    });

    expect(row()).toBe(before);
  });

  test('правила полей другого варианта не запускаются', async () => {
    const { order, scope, stateOf, append, change, row } = setup();
    await append();

    await allSettled(order.submit, { scope, params: {} });
    expect(row().errors).toEqual({ 'document.number': 'Enter the number' });
    expect(stateOf().errors).toEqual({ 'billing.number': 'Enter the number' });

    await change({ row: 'r1', field: 'document.type', value: 'foreign' });
    expect(row().errors).toEqual({
      'document.number': 'Enter the number',
      'document.citizenship': 'Choose a citizenship',
    });

    await change({ row: 'r1', field: 'document.citizenship', value: 'kz' });
    await change({ row: 'r1', field: 'document.number', value: '1' });
    expect(row().errors).toEqual({});
  });

  test('смена варианта убирает отметки и ручные ошибки прежних полей; новые поля проверяются, если группа уже проверялась', async () => {
    const { order, scope, append, change, row } = setup('change');
    await append();
    await change({ row: 'r1', field: 'document.type', value: 'foreign' });
    await change({ row: 'r1', field: 'document.number', value: '1' });
    await change({ row: 'r1', field: 'document.number', value: '' });
    await allSettled(order.lists.passengers.blur, {
      scope,
      params: { row: 'r1', field: 'document.citizenship' },
    });
    await allSettled(order.lists.passengers.setErrors, {
      scope,
      params: { row: 'r1', errors: { 'document.citizenship': 'Not accepted' } },
    });
    expect(Object.keys(row().errors)).toEqual([
      'document.number',
      'document.citizenship',
    ]);

    await change({ row: 'r1', field: 'document.type', value: 'passport' });

    // Группа уже проверялась, поэтому поля нового варианта проверяются сразу:
    // номер снова пуст — и это видно, а не спрятано до следующей правки.
    expect(row().errors).toEqual({ 'document.number': 'Enter the number' });
    expect(row().touched).toEqual({});
    expect(row().manual).toEqual({});
  });

  test('setErrors для поля другого варианта не ставит ошибку — иначе её нечем снять', async () => {
    const { order, scope, append, row } = setup();
    await append();

    await allSettled(order.lists.passengers.setErrors, {
      scope,
      params: { row: 'r1', errors: { 'document.citizenship': 'Not accepted' } },
    });

    expect(row().errors).toEqual({});
    expect(order.isValid(scope.getState(order.model.$instances).default!)).toBe(
      true,
    );
  });

  test('правило читает вложенную строку с текущим вариантом', async () => {
    const { order, scope, append, change, row } = setup();
    await append();
    await change({ row: 'r1', field: 'document.type', value: 'military' });
    await change({ row: 'r1', field: 'document.number', value: '7' });

    await allSettled(order.submit, { scope, params: {} });
    expect(row().errors).toEqual({ 'document.startDate': 'Enter the date' });

    await change({ row: 'r1', field: 'document.notServed', value: true });
    expect(row().errors).toEqual({});
  });

  test('append и reset принимают любой вариант: недостающие поля берутся из его начальных значений', async () => {
    const { order, scope, stateOf, append, change, row } = setup();

    await append({
      values: { document: { type: 'foreign', citizenship: 'uz' } },
    });
    expect(row().values).toEqual({
      name: '',
      'document.type': 'foreign',
      'document.number': '',
      'document.citizenship': 'uz',
    });

    await allSettled(order.reset, {
      scope,
      params: {
        values: { billing: { type: 'military', notServed: true } },
        lists: {
          passengers: [{ document: { type: 'military', number: '9' } }],
        },
      },
    });
    expect(order.getValues(stateOf())).toEqual({
      contact: '',
      billing: {
        type: 'military',
        number: '',
        startDate: null,
        notServed: true,
      },
      passengers: [
        {
          name: '',
          document: {
            type: 'military',
            number: '9',
            startDate: null,
            notServed: false,
          },
        },
      ],
    });
    expect(order.isDirty(stateOf())).toBe(false);

    await change({ row: 'r2', field: 'document.type', value: 'passport' });
    expect(order.isDirty(stateOf())).toBe(true);
  });

  test('submitted несёт значения с текущими вариантами', async () => {
    const { order, scope, append, change } = setup();
    const submitted: unknown[] = [];
    createWatch({
      unit: order.submitted,
      scope,
      fn: ({ values }) => submitted.push(values),
    });
    await append({ values: { document: { type: 'foreign', number: '5' } } });
    await change({ row: 'r1', field: 'document.citizenship', value: 'kz' });
    await allSettled(order.change, {
      scope,
      params: { field: 'billing.number', value: '1' },
    });

    await allSettled(order.submit, { scope, params: {} });

    expect(submitted).toEqual([
      {
        contact: '',
        billing: { type: 'passport', number: '1' },
        passengers: [
          {
            name: '',
            document: { type: 'foreign', number: '5', citizenship: 'kz' },
          },
        ],
      },
    ]);
  });

  test('начальный вариант можно задать третьим аргументом', () => {
    const started = form({
      name: uniq('started'),
      initial: {
        document: variants('kind', { a: { x: 1 }, b: { y: '' } }, 'b'),
      },
    });

    expect(started.initialState.values).toEqual({
      'document.kind': 'b',
      'document.y': '',
    });
  });
});

describe('типы', () => {
  test('значение группы — объединение вариантов; поля — пути по всем вариантам', () => {
    const { order } = setup();
    type Values = ValuesOf<typeof order>;

    expectTypeOf<Values['billing']>().toEqualTypeOf<
      | { type: 'passport'; number: string }
      | { type: 'foreign'; number: string; citizenship: Citizenship | null }
      | {
          type: 'military';
          number: string;
          startDate: string | null;
          notServed: boolean;
        }
    >();

    type Fields = FieldsOf<{ document: ReturnType<typeof documentVariants> }>;

    expectTypeOf<keyof Fields>().toEqualTypeOf<
      | 'document.type'
      | 'document.number'
      | 'document.citizenship'
      | 'document.startDate'
      | 'document.notServed'
    >();
    expectTypeOf<Fields['document.type']>().toEqualTypeOf<
      'passport' | 'foreign' | 'military'
    >();
    expectTypeOf<
      Fields['document.citizenship']
    >().toEqualTypeOf<Citizenship | null>();
  });
});

describe('React', () => {
  test('поле другого варианта читается как отсутствующее и появляется после смены типа', async () => {
    const { order, scope, append } = setup();
    await append();

    function Citizenship() {
      const field = useListField(
        order,
        'passengers',
        'r1',
        'document.citizenship',
      );
      const type = useListField(order, 'passengers', 'r1', 'document.type');

      return (
        <output>{`${type.value}|${String(field.value)}|${field.error ?? ''}`}</output>
      );
    }
    render(
      <Provider value={scope}>
        <Citizenship />
      </Provider>,
    );
    expect(screen.getByRole('status').textContent).toBe('passport|undefined|');

    await act(() =>
      allSettled(order.lists.passengers.change, {
        scope,
        params: { row: 'r1', field: 'document.type', value: 'foreign' },
      }),
    );
    expect(screen.getByRole('status').textContent).toBe('foreign|null|');
  });
});
