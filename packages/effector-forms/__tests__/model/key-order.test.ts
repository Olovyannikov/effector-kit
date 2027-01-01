import { describe, expect, it } from 'vitest';

import { form, group } from '../../lib';
describe('порядок ключей значений', () => {
  it('значения идут в порядке описания формы, группа — на своём месте', () => {
    const order = form({
      name: 'key-order',
      initial: {
        first: '',
        address: group({ city: '', street: '' }),
        last: '',
      },
    });

    const values = order.getValues({
      ...order.initialState,
      values: { ...order.initialState.values, 'address.street': 'Main' },
    });

    expect(JSON.stringify(values)).toBe(
      '{"first":"","address":{"city":"","street":"Main"},"last":""}',
    );
  });
});
