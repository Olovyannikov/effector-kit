import { createQuery as createFarfetchedQuery } from '@farfetched/core';
import { allSettled, attach, createEffect, fork, serialize } from 'effector';
import { createQuery } from 'effector-refetch';
import { describe, expect, test } from 'vitest';

import { model } from '../lib';

// Пример из руководства («Запрос внутри модели»): код тот же, что на странице.

interface Details {
  id: string;
  title: string;
}

const fetchDetailsFx = createEffect<string, Details>();

// Farfetched: у каждого экземпляра свой запрос — свои данные, статус и ошибка.
const Products = model(
  ({ id }) => {
    const detailsQuery = createFarfetchedQuery({
      // Имя даёт приватным сторам запроса стабильные sid для снимка.
      name: 'details',
      effect: attach({ effect: fetchDetailsFx, mapParams: () => id }),
    });

    return {
      details: detailsQuery.$data,
      loading: detailsQuery.$pending,
      failed: detailsQuery.$failed,
      load: detailsQuery.start,
    };
  },
  { name: 'queries-products' },
);

// effector-refetch: то же с его запросом.
const Articles = model(
  ({ id }) => {
    const detailsQuery = createQuery({
      effect: attach({ effect: fetchDetailsFx, mapParams: () => id }),
    });

    return {
      details: detailsQuery.$data,
      loading: detailsQuery.$pending,
      load: detailsQuery.start,
    };
  },
  { name: 'queries-articles' },
);

function setup() {
  const log: string[] = [];
  const gates: Record<string, () => void> = {};
  const scope = fork({
    handlers: [
      [
        fetchDetailsFx,
        async (id: string): Promise<Details> => {
          log.push(id);
          await new Promise<void>(resolve => {
            gates[id] = resolve;
          });

          if (id === 'broken') {
            throw new Error('Not found');
          }

          return { id, title: `Title of ${id}` };
        },
      ],
    ],
  });
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));

  return { scope, log, gates, tick };
}

describe('запрос внутри описания модели', () => {
  test('Farfetched: у каждого экземпляра свой запрос', async () => {
    const { scope, log, gates, tick } = setup();

    await allSettled(Products.instances.create, {
      scope,
      params: ['a', 'b', 'broken'].map(id => ({ id })),
    });
    void allSettled(Products.load, {
      scope,
      params: [{ id: 'a' }, { id: 'b' }, { id: 'broken' }],
    });
    await tick();

    expect(log).toEqual(['a', 'b', 'broken']);
    expect(scope.getState(Products.instances.$state)).toEqual({
      a: { details: null, loading: true, failed: false },
      b: { details: null, loading: true, failed: false },
      broken: { details: null, loading: true, failed: false },
    });

    // Ответы приходят независимо.
    gates['b']!();
    gates['broken']!();
    await tick();

    expect(scope.getState(Products.instances.$state)).toEqual({
      a: { details: null, loading: true, failed: false },
      b: {
        details: { id: 'b', title: 'Title of b' },
        loading: false,
        failed: false,
      },
      broken: { details: null, loading: false, failed: true },
    });

    gates['a']!();
    await allSettled(scope);

    expect(scope.getState(Products.instances.$state).a?.details).toEqual({
      id: 'a',
      title: 'Title of a',
    });

    // Экземпляр убран — его запрос уничтожен вместе с ним.
    await allSettled(Products.instances.delete, { scope, params: 'a' });
    await tick();
    await allSettled(Products.load, { scope, params: { id: 'a' } });
    expect(log).toEqual(['a', 'b', 'broken']);
  });

  test('effector-refetch: то же самое', async () => {
    const { scope, gates, tick } = setup();

    await allSettled(Articles.instances.create, {
      scope,
      params: [{ id: 'x' }, { id: 'y' }],
    });
    void allSettled(Articles.load, { scope, params: { id: 'x' } });
    await tick();

    expect(scope.getState(Articles.instances.$state)).toMatchObject({
      x: { loading: true },
      y: { loading: false },
    });

    gates['x']!();
    await allSettled(scope);

    expect(scope.getState(Articles.instances.$state)).toMatchObject({
      x: { details: { id: 'x', title: 'Title of x' }, loading: false },
      y: { loading: false },
    });
  });

  test('что попадает в снимок', async () => {
    const { scope, gates, tick } = setup();

    await allSettled(Products.instances.create, { scope, params: { id: 'a' } });
    void allSettled(Products.load, { scope, params: { id: 'a' } });
    await tick();
    gates['a']!();
    await allSettled(scope);

    const data = serialize(scope);

    expect(Object.keys(data)).toEqual(['queries-products']);
    const hydrated = fork({ values: JSON.parse(JSON.stringify(data)) });
    await allSettled(Products.instances.activate, { scope: hydrated });
    expect(hydrated.getState(Products.instances.$state).a).toMatchObject({
      details: { id: 'a', title: 'Title of a' },
      loading: false,
    });
  });
});
