/** @vitest-environment jsdom */

import { act, cleanup, render, screen } from '@testing-library/react';
import { allSettled, createWatch, fork } from 'effector';
import { Provider } from 'effector-react';
import { afterEach, describe, expect, expectTypeOf, test } from 'vitest';
import { z } from 'zod';

import { DEFAULT_FORM_ID, form, group, required, type ValuesOf } from '../lib';
import { useFormValues, useList, useListField } from '../lib/react';

afterEach(cleanup);

let counter = 0;
const uniq = (name: string) => `row-groups-${name}-${counter++}`;

function setup(validateOn: 'submit' | 'change' = 'submit') {
  const order = form({
    name: uniq('order'),
    initial: { contact: '' },
    lists: {
      passengers: {
        initial: {
          name: '',
          document: group({ type: 'passport', number: '' }),
        },
        validate: {
          name: required('Enter a name'),
          'document.number': (value, row, all) =>
            value === ''
              ? `Enter the number of the ${row.document.type}`
              : all.contact === value
                ? 'Not the contact'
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
  const append = (
    values?: Parameters<typeof order.lists.passengers.append>[0],
  ) =>
    allSettled(order.lists.passengers.append, { scope, params: values ?? {} });
  const change = (
    params: Parameters<typeof order.lists.passengers.change>[0],
  ) => allSettled(order.lists.passengers.change, { scope, params });

  return { order, scope, stateOf, append, change };
}

describe('группы в строках списка', () => {
  test('значения строки вложены, поля строки в состоянии названы путями', async () => {
    const { order, stateOf, append } = setup();

    await append();
    await append({ values: { name: 'Ann', document: { number: '42' } } });

    expect(order.getValues(stateOf()).passengers).toEqual([
      { name: '', document: { type: 'passport', number: '' } },
      { name: 'Ann', document: { type: 'passport', number: '42' } },
    ]);
    expect(stateOf().lists.passengers.rows.r2?.values).toEqual({
      name: 'Ann',
      'document.type': 'passport',
      'document.number': '42',
    });
  });

  test('change, blur, setErrors и ошибки работают по пути поля строки', async () => {
    const { order, scope, stateOf, append, change } = setup('change');
    await append();

    await change({ row: 'r1', field: 'document.number', value: '1' });
    await change({ row: 'r1', field: 'document.number', value: '' });
    // Правило читает соседнее поле группы: ошибка следует за типом документа.
    await change({ row: 'r1', field: 'document.type', value: 'visa' });
    expect(stateOf().lists.passengers.rows.r1?.errors).toEqual({
      'document.number': 'Enter the number of the visa',
    });

    await change({ row: 'r1', field: 'document.number', value: '7' });
    await allSettled(order.lists.passengers.blur, {
      scope,
      params: { row: 'r1', field: 'document.number' },
    });
    await allSettled(order.lists.passengers.setErrors, {
      scope,
      params: { row: 'r1', errors: { 'document.type': 'Not accepted' } },
    });

    const row = stateOf().lists.passengers.rows.r1!;
    expect(row.errors).toEqual({ 'document.type': 'Not accepted' });
    expect(row.touched).toEqual({ 'document.number': true });
    expect(order.isDirty(stateOf())).toBe(true);
  });

  test('правило строки видит вложенную строку и всю форму', async () => {
    const { order, scope, stateOf, append, change } = setup('change');
    await append();
    await allSettled(order.change, {
      scope,
      params: { field: 'contact', value: '555' },
    });

    await change({ row: 'r1', field: 'document.number', value: '555' });

    expect(stateOf().lists.passengers.rows.r1?.errors).toEqual({
      'document.number': 'Not the contact',
    });
  });

  test('submit проверяет поля групп строк; submitted несёт вложенные строки', async () => {
    const { order, scope, stateOf, append, change } = setup();
    const submitted: unknown[] = [];
    createWatch({
      unit: order.submitted,
      scope,
      fn: ({ values }) => submitted.push(values),
    });
    await append();

    await allSettled(order.submit, { scope, params: {} });
    expect(stateOf().lists.passengers.rows.r1?.errors).toEqual({
      name: 'Enter a name',
      'document.number': 'Enter the number of the passport',
    });

    await change({ row: 'r1', field: 'name', value: 'Ann' });
    await change({ row: 'r1', field: 'document.number', value: '42' });
    await allSettled(order.submit, { scope, params: {} });

    expect(submitted).toEqual([
      {
        contact: '',
        passengers: [
          { name: 'Ann', document: { type: 'passport', number: '42' } },
        ],
      },
    ]);
  });

  test('reset загружает вложенные строки и возвращает к ним', async () => {
    const { order, scope, stateOf, change } = setup();

    await allSettled(order.reset, {
      scope,
      params: {
        lists: { passengers: [{ name: 'Ann', document: { number: '42' } }] },
      },
    });
    expect(order.isDirty(stateOf())).toBe(false);

    await change({ row: 'r1', field: 'document.number', value: '0' });
    await allSettled(order.reset, { scope, params: {} });

    expect(order.getValues(stateOf()).passengers).toEqual([
      { name: 'Ann', document: { type: 'passport', number: '42' } },
    ]);
  });

  test('схема формы: замечание по пути попадает в поле группы строки', async () => {
    const trip = form({
      name: uniq('trip'),
      initial: {},
      lists: {
        passengers: {
          initial: { name: '', document: group({ number: '' }) },
        },
      },
      schema: z.object({
        passengers: z
          .array(
            z.object({
              name: z.string().min(1, 'Enter a name'),
              document: z.object({
                number: z.string().regex(/^\d+$/, 'Digits only'),
              }),
            }),
          )
          .min(1, 'Add a passenger'),
      }),
    });
    const scope = fork();
    const stateOf = () =>
      scope.getState(trip.model.$instances)[DEFAULT_FORM_ID]!;

    await allSettled(trip.submit, { scope, params: {} });
    expect(stateOf().lists.passengers.error).toBe('Add a passenger');

    await allSettled(trip.lists.passengers.append, {
      scope,
      params: { values: { name: 'Ann', document: { number: 'x' } } },
    });
    await allSettled(trip.submit, { scope, params: {} });

    expect(stateOf().lists.passengers.rows.r1?.errors).toEqual({
      'document.number': 'Digits only',
    });
  });

  test('асинхронное правило поля группы строки получает вложенную строку', async () => {
    const seen: unknown[] = [];
    const trip = form({
      name: uniq('async'),
      initial: {},
      lists: {
        passengers: {
          initial: { document: group({ number: '' }) },
          validateAsync: {
            'document.number': async (value, row) => {
              seen.push(row);

              return value === '0' ? 'Unknown document' : null;
            },
          },
        },
      },
      validateOn: 'change',
    });
    const scope = fork();
    await allSettled(trip.lists.passengers.append, { scope, params: {} });

    await allSettled(trip.lists.passengers.change, {
      scope,
      params: { row: 'r1', field: 'document.number', value: '0' },
    });

    expect(
      scope.getState(trip.model.$instances)[DEFAULT_FORM_ID]?.lists.passengers
        .rows.r1?.errors,
    ).toEqual({ 'document.number': 'Unknown document' });
    expect(seen).toEqual([{ document: { number: '0' } }]);
  });

  test('типы: пути полей строки проверяются, значения строк вложены', () => {
    const { order } = setup();

    expectTypeOf<ValuesOf<typeof order>['passengers'][number]>().toEqualTypeOf<{
      name: string;
      document: { type: string; number: string };
    }>();

    // @ts-expect-error такого поля в строке нет
    order.lists.passengers.change({
      row: 'r1',
      field: 'document.series',
      value: '',
    });
    // @ts-expect-error группа — не поле
    order.lists.passengers.change({ row: 'r1', field: 'document', value: {} });
  });
});

describe('React', () => {
  test('useListField по пути; строка без групп работает как раньше', async () => {
    const { order, scope, append } = setup('change');
    await append();
    let renders = 0;

    function Number({ row }: { row: string }) {
      renders += 1;
      const field = useListField(order, 'passengers', row, 'document.number');

      return <output aria-label="number">{field.value}</output>;
    }
    function Rest() {
      const list = useList(order, 'passengers');
      const values = useFormValues(order);
      const name = useListField(order, 'passengers', 'r1', 'name');

      return (
        <output aria-label="rest">
          {`${list.rowIds.length}|${name.value}|${values.passengers[0]?.document.type}`}
        </output>
      );
    }
    render(
      <Provider value={scope}>
        <Number row="r1" />
        <Rest />
      </Provider>,
    );
    const before = renders;

    await act(() =>
      allSettled(order.lists.passengers.change, {
        scope,
        params: { row: 'r1', field: 'name', value: 'Ann' },
      }),
    );
    expect(screen.getByLabelText('rest').textContent).toBe('1|Ann|passport');
    expect(renders).toBe(before);

    await act(() =>
      allSettled(order.lists.passengers.change, {
        scope,
        params: { row: 'r1', field: 'document.number', value: '42' },
      }),
    );
    expect(screen.getByLabelText('number').textContent).toBe('42');
  });
});
