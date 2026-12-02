import { allSettled, createWatch, fork } from 'effector';
import * as v from 'valibot';
import { describe, expect, expectTypeOf, test } from 'vitest';
import { z } from 'zod';

import {
  form,
  type FormValues,
  type OutputOf,
  type StandardSchema,
  type ValuesOf,
} from '../lib';

let counter = 0;
const uniq = (name: string) => `so-${name}-${counter++}`;

interface OrderInput {
  customer: string;
  age: string;
  items: { title: string; qty: string }[];
}

interface OrderOutput {
  customer: string;
  age: number;
  items: { title: string; qty: number }[];
}

// Схема, как у zod или valibot: проверяет и преобразует — обрезает пробелы, приводит числа.
const orderSchema: StandardSchema<OrderInput, OrderOutput> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: value => {
      const input = value as OrderInput;
      const age = Number(input.age);

      if (input.customer.trim() === '') {
        return { issues: [{ message: 'Enter a name', path: ['customer'] }] };
      }

      if (Number.isNaN(age)) {
        return { issues: [{ message: 'Not a number', path: ['age'] }] };
      }

      return {
        value: {
          customer: input.customer.trim(),
          age,
          items: input.items.map(item => ({
            title: item.title.trim(),
            qty: Number(item.qty),
          })),
        },
      };
    },
  },
};

function setup() {
  const order = form({
    name: uniq('order'),
    initial: { customer: '', age: '' },
    lists: { items: { initial: { title: '', qty: '1' } } },
    schema: orderSchema,
  });
  const scope = fork();
  const submitted: unknown[] = [];
  createWatch({
    unit: order.submitted,
    scope,
    fn: payload => submitted.push(payload),
  });

  return { order, scope, submitted };
}

describe('результат схемы формы', () => {
  test('submitted несёт и введённые значения, и результат схемы', async () => {
    const { order, scope, submitted } = setup();

    await allSettled(order.reset, {
      scope,
      params: {
        values: { customer: '  Ann ', age: '30' },
        lists: { items: [{ title: ' Tea ', qty: '2' }] },
      },
    });
    await allSettled(order.submit, { scope, params: {} });

    expect(submitted).toEqual([
      {
        id: 'default',
        values: {
          customer: '  Ann ',
          age: '30',
          items: [{ title: ' Tea ', qty: '2' }],
        },
        output: { customer: 'Ann', age: 30, items: [{ title: 'Tea', qty: 2 }] },
      },
    ]);
  });

  test('форма хранит введённое: схема не переписывает значения полей', async () => {
    const { order, scope } = setup();

    await allSettled(order.reset, {
      scope,
      params: { values: { customer: '  Ann ', age: '30' } },
    });
    await allSettled(order.submit, { scope, params: {} });

    expect(scope.getState(order.model.$instances).default?.values).toEqual({
      customer: '  Ann ',
      age: '30',
    });
  });

  test('форма с ошибкой схемы не отправляется', async () => {
    const { order, scope, submitted } = setup();

    await allSettled(order.reset, {
      scope,
      params: { values: { customer: 'Ann', age: 'old' } },
    });
    await allSettled(order.submit, { scope, params: {} });

    expect(submitted).toEqual([]);
  });

  test('без схемы output — те же значения', async () => {
    const plain = form({ name: uniq('plain'), initial: { title: 'A' } });
    const scope = fork();
    const submitted: { values: unknown; output: unknown }[] = [];
    createWatch({
      unit: plain.submitted,
      scope,
      fn: payload => submitted.push(payload),
    });

    await allSettled(plain.submit, { scope, params: {} });

    expect(submitted[0]?.output).toBe(submitted[0]?.values);
    expect(submitted[0]?.output).toEqual({ title: 'A' });
  });

  test('типы: output выводится из схемы, без схемы равен значениям', () => {
    const { order } = setup();
    const plain = form({ name: uniq('plain'), initial: { title: 'A' } });

    expectTypeOf<OutputOf<typeof order>>().toEqualTypeOf<OrderOutput>();
    expectTypeOf<ValuesOf<typeof order>>().toEqualTypeOf<
      FormValues<
        { customer: string; age: string },
        { items: { title: string; qty: string } }
      >
    >();
    expectTypeOf<OutputOf<typeof plain>>().toEqualTypeOf<
      ValuesOf<typeof plain>
    >();
  });
});

describe('настоящие библиотеки схем', () => {
  test('zod: приведение типов и значения по умолчанию', async () => {
    const signup = form({
      name: uniq('zod'),
      initial: { email: '', age: '' },
      schema: z.object({
        email: z.string().trim().toLowerCase().pipe(z.email('Not an email')),
        age: z.coerce.number().min(18, 'Adults only'),
        plan: z.string().default('free'),
      }),
    });
    const scope = fork();
    const outputs: OutputOf<typeof signup>[] = [];
    createWatch({
      unit: signup.submitted,
      scope,
      fn: ({ output }) => outputs.push(output),
    });

    await allSettled(signup.reset, {
      scope,
      params: { values: { email: ' Ann@Example.com ', age: '12' } },
    });
    await allSettled(signup.submit, { scope, params: {} });

    expect(outputs).toEqual([]);
    expect(scope.getState(signup.model.$instances).default?.errors).toEqual({
      age: 'Adults only',
    });

    await allSettled(signup.change, {
      scope,
      params: { field: 'age', value: '30' },
    });
    await allSettled(signup.submit, { scope, params: {} });

    expect(outputs).toEqual([
      { email: 'ann@example.com', age: 30, plan: 'free' },
    ]);
    expectTypeOf<OutputOf<typeof signup>>().toEqualTypeOf<{
      email: string;
      age: number;
      plan: string;
    }>();
  });

  test('valibot: преобразование в схеме', async () => {
    const profile = form({
      name: uniq('valibot'),
      initial: { nick: '', tags: '' },
      schema: v.object({
        nick: v.pipe(v.string(), v.trim(), v.minLength(2, 'Too short')),
        tags: v.pipe(
          v.string(),
          v.transform(value => value.split(',').map(tag => tag.trim())),
        ),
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
      params: { values: { nick: ' ann ', tags: 'a, b' } },
    });
    await allSettled(profile.submit, { scope, params: {} });

    expect(outputs).toEqual([{ nick: 'ann', tags: ['a', 'b'] }]);
    expectTypeOf<OutputOf<typeof profile>>().toEqualTypeOf<{
      nick: string;
      tags: string[];
    }>();
  });
});
