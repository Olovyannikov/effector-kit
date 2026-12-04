/** @vitest-environment jsdom */

import { act, cleanup, render, screen } from '@testing-library/react';
import { allSettled, fork } from 'effector';
import { Provider } from 'effector-react';
import { afterEach, describe, expect, test } from 'vitest';

import { DEFAULT_FORM_ID, form, group, required } from '../lib';
import { useListRow } from '../lib/react';

afterEach(cleanup);

let counter = 0;
const uniq = (name: string) => `rows-api-${name}-${counter++}`;

function setup() {
  const order = form({
    name: uniq('order'),
    initial: {},
    lists: {
      items: {
        initial: { title: '', meta: group({ qty: 1 }) },
        validate: { title: required('Name the item') },
      },
    },
    validateOn: 'change',
  });
  const scope = fork();
  const list = () =>
    (
      scope.getState(order.model.$instances)[DEFAULT_FORM_ID] ??
      order.initialState
    ).lists.items;

  return { order, scope, list };
}

describe('строки списка: несколько за раз', () => {
  test('append с count добавляет несколько одинаковых строк; id не повторяются', async () => {
    const { order, scope, list } = setup();

    await allSettled(order.lists.items.append, {
      scope,
      params: { count: 3, values: { title: 'Tea' } },
    });
    await allSettled(order.lists.items.append, { scope, params: { count: 0 } });
    await allSettled(order.lists.items.append, { scope, params: {} });

    expect(list().ids).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(list().rows.r3?.values).toEqual({ title: 'Tea', 'meta.qty': 1 });
    expect(list().rows.r4?.values.title).toBe('');
  });

  test('remove принимает несколько строк; неизвестные пропускаются', async () => {
    const { order, scope, list } = setup();
    await allSettled(order.lists.items.append, { scope, params: { count: 4 } });

    await allSettled(order.lists.items.remove, {
      scope,
      params: { row: ['r2', 'r4', 'nope'] },
    });

    expect(list().ids).toEqual(['r1', 'r3']);
    expect(Object.keys(list().rows)).toEqual(['r1', 'r3']);
  });
});

describe('useListRow', () => {
  test('вся строка одним хуком: значения по путям, ошибки, запись; чужая строка не перерисовывает', async () => {
    const { order, scope } = setup();
    await allSettled(order.lists.items.append, { scope, params: { count: 2 } });
    const renders = { r1: 0, r2: 0 };

    function Row({ row }: { row: 'r1' | 'r2' }) {
      renders[row] += 1;
      const view = useListRow(order, 'items', row);

      return (
        <button
          aria-label={row}
          onClick={() => view.change('meta.qty', view.values['meta.qty'] + 1)}
        >
          {`${view.exists}|${view.values.title}|${view.values['meta.qty']}|${view.errors.title ?? ''}`}
        </button>
      );
    }
    render(
      <Provider value={scope}>
        <Row row="r1" />
        <Row row="r2" />
      </Provider>,
    );
    const before = renders.r2;

    await act(async () => {
      screen.getByLabelText('r1').click();
    });
    await act(() =>
      allSettled(order.lists.items.change, {
        scope,
        params: { row: 'r1', field: 'title', value: 'x' },
      }),
    );
    await act(() =>
      allSettled(order.lists.items.change, {
        scope,
        params: { row: 'r1', field: 'title', value: '' },
      }),
    );

    expect(screen.getByLabelText('r1').textContent).toBe(
      'true||2|Name the item',
    );
    expect(renders.r2).toBe(before);

    // Удалённая строка дочитывается как пустая.
    await act(() =>
      allSettled(order.lists.items.remove, { scope, params: { row: 'r1' } }),
    );
    expect(screen.getByLabelText('r1').textContent).toBe('false||1|');
  });
});
