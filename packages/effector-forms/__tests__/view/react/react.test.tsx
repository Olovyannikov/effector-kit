/** @vitest-environment jsdom */

import { act, cleanup, renderHook } from '@testing-library/react';
import { allSettled, createWatch, fork, type Scope } from 'effector';
import { Provider } from 'effector-react';
import type { PropsWithChildren } from 'react';
import { afterEach, describe, expect, expectTypeOf, test } from 'vitest';

import { form, required } from '../../../lib';
import {
  useField,
  useForm,
  useFormValues,
  useList,
  useListField,
} from '../../../lib/view/react';

const order = form({
  name: 'react-order',
  initial: { customer: '', comment: '' },
  validate: { customer: required('Enter a name') },
  lists: {
    items: {
      initial: { title: '', qty: 1 },
      validate: { title: required('Name the item') },
    },
  },
});

const wrapperFor =
  (scope: Scope) =>
  ({ children }: PropsWithChildren) => (
    <Provider value={scope}>{children}</Provider>
  );

afterEach(cleanup);

describe('хуки формы', () => {
  test('useField: значение, запись, ошибка; чужое поле не перерисовывает', async () => {
    const scope = fork();
    let renders = 0;
    const { result } = renderHook(
      () => {
        renders += 1;

        return useField(order, 'customer');
      },
      { wrapper: wrapperFor(scope) },
    );

    expect(result.current).toMatchObject({
      value: '',
      error: undefined,
      touched: false,
      dirty: false,
    });
    expectTypeOf(result.current.value).toEqualTypeOf<string>();
    expectTypeOf(result.current.change).parameters.toEqualTypeOf<[string]>();

    act(() => {
      result.current.change('Ann');
    });
    expect(result.current).toMatchObject({ value: 'Ann', dirty: true });
    expect(renders).toBe(2);

    await act(async () => {
      await allSettled(order.change, {
        scope,
        params: { field: 'comment', value: 'Call me' },
      });
    });
    expect(renders).toBe(2);

    act(() => {
      result.current.blur();
    });
    expect(result.current.touched).toBe(true);

    await act(async () => {
      await allSettled(order.change, {
        scope,
        params: { field: 'customer', value: '' },
      });
      await allSettled(order.submit, { scope, params: {} });
    });
    expect(result.current.error).toBe('Enter a name');
  });

  test('useForm: флаги и отправка; набор текста не перерисовывает', async () => {
    const scope = fork();
    const submitted: unknown[] = [];
    let renders = 0;

    createWatch({ unit: order.submitted, scope, fn: p => submitted.push(p) });

    const { result } = renderHook(
      () => {
        renders += 1;

        return useForm(order);
      },
      { wrapper: wrapperFor(scope) },
    );

    expect(result.current).toMatchObject({
      isValid: true,
      isDirty: false,
      submitCount: 0,
    });

    let prevented = false;

    act(() => {
      result.current.onSubmit({ preventDefault: () => (prevented = true) });
    });
    expect(prevented).toBe(true);
    expect(result.current).toMatchObject({ isValid: false, submitCount: 1 });

    await act(async () => {
      await allSettled(order.change, {
        scope,
        params: { field: 'customer', value: 'A' },
      });
    });
    const afterFirstLetter = renders;

    await act(async () => {
      await allSettled(order.change, {
        scope,
        params: { field: 'customer', value: 'An' },
      });
      await allSettled(order.change, {
        scope,
        params: { field: 'customer', value: 'Ann' },
      });
    });
    expect(renders).toBe(afterFirstLetter);
    expect(result.current).toMatchObject({ isValid: true, isDirty: true });

    act(() => {
      result.current.submit();
    });
    expect(submitted).toMatchObject([
      {
        id: 'default',
        values: { customer: 'Ann', comment: '', items: [] },
      },
    ]);

    act(() => {
      result.current.reset();
    });
    expect(result.current).toMatchObject({ isDirty: false, submitCount: 0 });
  });

  test('useList и useListField: строки, запись в строку, удаление', async () => {
    const scope = fork();
    const { result } = renderHook(() => useList(order, 'items'), {
      wrapper: wrapperFor(scope),
    });

    act(() => {
      result.current.append();
      result.current.append({ title: 'Tea' });
    });
    expect(result.current.rowIds).toEqual(['r1', 'r2']);

    let renders = 0;
    const field = renderHook(
      () => {
        renders += 1;

        return useListField(order, 'items', 'r1', 'title');
      },
      { wrapper: wrapperFor(scope) },
    );

    expectTypeOf(field.result.current.value).toEqualTypeOf<string>();

    act(() => {
      field.result.current.change('Milk');
    });
    expect(field.result.current).toMatchObject({ value: 'Milk', dirty: true });

    const afterChange = renders;
    const idsBefore = result.current.rowIds;

    await act(async () => {
      await allSettled(order.lists.items.change, {
        scope,
        params: { row: 'r2', field: 'qty', value: 5 },
      });
    });
    // чужая строка не перерисовывает поле, запись в строку — список
    expect(renders).toBe(afterChange);
    expect(result.current.rowIds).toBe(idsBefore);

    act(() => {
      result.current.move('r2', 0);
    });
    expect(result.current.rowIds).toEqual(['r2', 'r1']);

    act(() => {
      result.current.remove('r1');
    });
    expect(result.current.rowIds).toEqual(['r2']);
    expect(field.result.current.value).toBe('');
  });

  test('несколько экземпляров и useFormValues', async () => {
    const scope = fork();
    const a = renderHook(() => useField(order, 'customer', 'a'), {
      wrapper: wrapperFor(scope),
    });
    const b = renderHook(() => useFormValues(order, 'b'), {
      wrapper: wrapperFor(scope),
    });

    act(() => {
      a.result.current.change('Only A');
    });

    expect(a.result.current.value).toBe('Only A');
    expect(b.result.current).toEqual({ customer: '', comment: '', items: [] });

    const before = b.result.current;

    await act(async () => {
      await allSettled(order.blur, {
        scope,
        params: { id: 'b', field: 'customer' },
      });
    });
    // touched не меняет значений — ссылка та же
    expect(b.result.current).toBe(before);

    await act(async () => {
      await allSettled(order.lists.items.append, {
        scope,
        params: { id: 'b', values: { title: 'Tea' } },
      });
    });
    expect(b.result.current.items).toEqual([{ title: 'Tea', qty: 1 }]);
  });
});

describe('ошибки формы и списка в хуках', () => {
  const basket = form({
    name: 'react-basket',
    initial: { promo: '' },
    lists: { items: { initial: { title: '' } } },
    schema: {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate: value => {
          const { promo, items } = value as {
            promo: string;
            items: unknown[];
          };
          const issues: { message: string; path?: string[] }[] = [];

          if (items.length === 0) {
            issues.push({ message: 'Add at least one item', path: ['items'] });
          }

          if (promo === 'expired') {
            issues.push({ message: 'The promo code cannot be applied' });
          }

          return issues.length > 0 ? { issues } : { value };
        },
      },
    },
  });

  test('useForm.error и useList.error показывают ошибки схемы без поля', async () => {
    const scope = fork();
    const { result } = renderHook(
      () => ({ form: useForm(basket), items: useList(basket, 'items') }),
      { wrapper: wrapperFor(scope) },
    );

    await act(async () => {
      await allSettled(basket.change, {
        scope,
        params: { field: 'promo', value: 'expired' },
      });
    });
    expect(result.current.form.error).toBeUndefined();

    act(() => {
      result.current.form.submit();
    });
    expect(result.current.form).toMatchObject({
      isValid: false,
      error: 'The promo code cannot be applied',
    });
    expect(result.current.items.error).toBe('Add at least one item');

    act(() => {
      result.current.items.append();
    });
    expect(result.current.items.error).toBeUndefined();

    await act(async () => {
      await allSettled(basket.change, {
        scope,
        params: { field: 'promo', value: '' },
      });
    });
    expect(result.current.form).toMatchObject({
      isValid: true,
      error: undefined,
    });
  });
});
