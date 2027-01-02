/** @vitest-environment jsdom */

import { act, cleanup, renderHook } from '@testing-library/react';
import { allSettled, fork, type Scope } from 'effector';
import { Provider } from 'effector-react';
import type { PropsWithChildren } from 'react';
import { afterEach, describe, expect, test } from 'vitest';

import { form, required } from '../../../lib';
import {
  useField,
  useForm,
  useList,
  useListRow,
} from '../../../lib/view/react';

afterEach(cleanup);

const order = form({
  name: 'idc-order',
  initial: { customer: '' },
  validate: { customer: required('Enter a name') },
  lists: { items: { initial: { title: '' } } },
});

const wrapperFor =
  (scope: Scope) =>
  ({ children }: PropsWithChildren) => (
    <Provider value={scope}>{children}</Provider>
  );

const instances = (scope: Scope) => scope.getState(order.$state);

describe('React-хуки форм при смене id', () => {
  test('useField и useForm читают и пишут новый экземпляр', async () => {
    const scope = fork();

    await allSettled(order.change, {
      scope,
      params: { id: 'one', field: 'customer', value: 'Ann' },
    });

    const { result, rerender } = renderHook(
      ({ id }: { id: string }) => ({
        field: useField(order, 'customer', id),
        form: useForm(order, id),
      }),
      { wrapper: wrapperFor(scope), initialProps: { id: 'one' } },
    );

    expect(result.current.field.value).toBe('Ann');
    expect(result.current.form.isDirty).toBe(true);

    rerender({ id: 'two' });
    expect(result.current.field.value).toBe('');
    expect(result.current.form.isDirty).toBe(false);

    await act(async () => {
      result.current.field.change('Bob');
      await allSettled(scope);
    });
    expect(result.current.field.value).toBe('Bob');
    expect(instances(scope).one!.values.customer).toBe('Ann');
    expect(instances(scope).two!.values.customer).toBe('Bob');

    await act(async () => {
      result.current.form.submit();
      await allSettled(scope);
    });
    expect(instances(scope).two!.submitCount).toBe(1);
    expect(instances(scope).one!.submitCount).toBe(0);

    rerender({ id: 'one' });
    expect(result.current.field.value).toBe('Ann');
  });

  test('useList и useListRow идут за новым экземпляром', async () => {
    const scope = fork();

    await allSettled(order.lists.items.append, {
      scope,
      params: { id: 'one', values: { title: 'Tea' } },
    });

    const firstRow = instances(scope).one!.lists.items.ids[0]!;
    const { result, rerender } = renderHook(
      ({ id }: { id: string }) => ({
        list: useList(order, 'items', id),
        row: useListRow(order, 'items', firstRow, id),
      }),
      { wrapper: wrapperFor(scope), initialProps: { id: 'one' } },
    );

    expect(result.current.list.rowIds).toEqual([firstRow]);
    expect(result.current.row.exists).toBe(true);
    expect(result.current.row.values.title).toBe('Tea');

    rerender({ id: 'two' });
    expect(result.current.list.rowIds).toEqual([]);
    expect(result.current.row.exists).toBe(false);

    await act(async () => {
      result.current.list.append({ title: 'Coffee' });
      await allSettled(scope);
    });
    expect(result.current.list.rowIds).toHaveLength(1);
    expect(instances(scope).one!.lists.items.ids).toEqual([firstRow]);
  });
});
