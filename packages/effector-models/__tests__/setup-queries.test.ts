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
      // Имя даёт сторам запроса sid; ключ экземпляра к ним добавит коллекция.
      name: 'details',
      effect: attach({ effect: fetchDetailsFx, mapParams: () => id ?? '' }),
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
      effect: attach({ effect: fetchDetailsFx, mapParams: () => id ?? '' }),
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

    await allSettled(Products.create, { scope, params: ['a', 'b', 'broken'] });
    void allSettled(Products.events.load, {
      scope,
      params: [{ id: 'a' }, { id: 'b' }, { id: 'broken' }],
    });
    await tick();

    expect(log).toEqual(['a', 'b', 'broken']);
    expect(scope.getState(Products.$instances)).toEqual({
      a: { details: null, loading: true, failed: false },
      b: { details: null, loading: true, failed: false },
      broken: { details: null, loading: true, failed: false },
    });

    // Ответы приходят независимо.
    gates['b']!();
    gates['broken']!();
    await tick();

    expect(scope.getState(Products.$instances)).toEqual({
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

    expect(scope.getState(Products.instance('a').details)).toEqual({
      id: 'a',
      title: 'Title of a',
    });

    // Экземпляр убран — его запрос уничтожен вместе с ним.
    await allSettled(Products.delete, { scope, params: 'a' });
    await tick();
    await allSettled(Products.events.load, { scope, params: { id: 'a' } });
    expect(log).toEqual(['a', 'b', 'broken']);
  });

  test('effector-refetch: то же самое', async () => {
    const { scope, gates, tick } = setup();

    await allSettled(Articles.create, { scope, params: ['x', 'y'] });
    void allSettled(Articles.events.load, { scope, params: { id: 'x' } });
    await tick();

    expect(scope.getState(Articles.$instances)).toMatchObject({
      x: { loading: true },
      y: { loading: false },
    });

    gates['x']!();
    await allSettled(scope);

    expect(scope.getState(Articles.$instances)).toMatchObject({
      x: { details: { id: 'x', title: 'Title of x' }, loading: false },
      y: { loading: false },
    });
  });

  test('что попадает в снимок', async () => {
    const { scope, gates, tick } = setup();

    await allSettled(Products.create, { scope, params: 'a' });
    void allSettled(Products.events.load, { scope, params: { id: 'a' } });
    await tick();
    gates['a']!();
    await allSettled(scope);

    const data = serialize(scope);

    // Farfetched даёт своим сторам sid, а коллекция добавляет к ним ключ экземпляра:
    // состояние запроса каждого экземпляра сериализуется само.
    expect(Object.keys(data).sort()).toEqual([
      'effector-models:queries-products:a|ff.details.$data',
      'effector-models:queries-products:a|ff.details.$stale',
      'effector-models:queries-products:a|ff.details.$status',
      'effector-models:queries-products:ids',
      'effector-models:queries-products:instances',
    ]);

    // И гидрируется: данные на месте, запроса на сервер нет.
    const hydrated = fork({ values: data });
    const { details, loading } = Products.instance('a');

    expect(hydrated.getState(details)).toEqual({
      id: 'a',
      title: 'Title of a',
    });
    expect(hydrated.getState(loading)).toBe(false);
  });
});
