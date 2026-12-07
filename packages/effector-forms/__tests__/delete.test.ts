import { allSettled, createWatch, fork } from 'effector';
import { describe, expect, test } from 'vitest';

import { form, required } from '../lib';

const order = form({
  name: 'delete-order',
  initial: { customer: '' },
  validate: { customer: required() },
});

describe('delete и $ids формы', () => {
  test('$ids — экземпляры, в которые писали; delete забывает их', async () => {
    const scope = fork();

    await allSettled(order.change, {
      scope,
      params: { id: 'a', field: 'customer', value: 'Ann' },
    });
    await allSettled(order.change, {
      scope,
      params: { id: 'b', field: 'customer', value: 'Bob' },
    });

    expect(scope.getState(order.$ids)).toEqual(['a', 'b']);

    await allSettled(order.delete, { scope, params: 'a' });

    expect(scope.getState(order.$ids)).toEqual(['b']);
    expect(scope.getState(order.model.$instances).a).toBeUndefined();
  });

  test('после delete экземпляр начинает с начального состояния', async () => {
    const scope = fork();
    const rejected: string[] = [];

    createWatch({
      unit: order.rejected,
      scope,
      fn: ({ id }) => rejected.push(id),
    });

    await allSettled(order.submit, { scope, params: { id: 'card' } });
    await allSettled(order.delete, { scope, params: ['card'] });
    await allSettled(order.change, {
      scope,
      params: { id: 'card', field: 'customer', value: 'Ann' },
    });

    const state = scope.getState(order.model.$instances).card!;

    expect(rejected).toEqual(['card']);
    expect(state.submitCount).toBe(0);
    expect(order.getValues(state).customer).toBe('Ann');
  });
});
