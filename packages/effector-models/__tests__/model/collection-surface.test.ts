import { allSettled, fork, serialize } from 'effector';
import { describe, expect, test } from 'vitest';

import { collection, model } from '../compat';

const Todos = collection({
  name: 'surface-todos',
  defaults: { title: '', done: false },
});

describe('публичная поверхность коллекции', () => {
  test('seed задаёт начальное состояние для fork({ values })', () => {
    const scope = fork({
      values: [Todos.seed({ a: { title: 'A', done: false } }, { first: 'a' })],
    });

    expect(scope.getState(Todos.$ids)).toEqual(['a']);
    expect(scope.getState(Todos.$aliases)).toEqual({ first: 'a' });
    expect(serialize(scope)).toEqual({
      'effector-models:surface-todos': {
        ids: ['a'],
        instances: { a: { title: 'A', done: false } },
        aliases: { first: 'a' },
      },
    });
  });

  test('restore заменяет состояние целиком, без фактов', async () => {
    const scope = fork();
    let created = 0;

    Todos.created.watch(() => {
      created += 1;
    });

    await allSettled(Todos.restore, {
      scope,
      params: {
        ids: ['b'],
        instances: { b: { title: 'B', done: true } },
        aliases: {},
      },
    });

    expect(scope.getState(Todos.$instances)).toEqual({
      b: { title: 'B', done: true },
    });
    expect(created).toBe(0);
  });

  test('служебного нет среди ключей, а $state нельзя записать', () => {
    expect(Object.keys(Todos).filter(key => key.startsWith('~'))).toEqual([]);

    const write = () =>
      // @ts-expect-error $state только для чтения: пишут команды или restore
      allSettled(Todos.$state, { scope: fork(), params: null });

    expect(write).toBeTypeOf('function');
  });

  test('у модели управление экземплярами отделено от команд', () => {
    const Counters = model(() => ({}), { serialize: 'ignore' });

    expect(Object.keys(Counters)).toEqual(['instances', 'outputs']);
  });
});
