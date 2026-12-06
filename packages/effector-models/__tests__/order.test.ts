import { allSettled, createWatch, fork } from 'effector';
import { describe, expect, test } from 'vitest';

import {
  child,
  collection,
  collectionState,
  lens,
  type MoveParams,
} from '../lib';

let counter = 0;
const uniq = (name: string) => `order-${name}-${counter++}`;

const letters = () => {
  const Items = collection({ name: uniq('items'), defaults: { n: 0 } });
  const scope = fork({
    values: [
      [
        Items.$state,
        collectionState(
          { a: { n: 3 }, b: { n: 1 }, c: { n: 2 }, d: { n: 1 } },
          { first: 'a' },
        ),
      ],
    ],
  });
  const move = async (params: MoveParams) => {
    await allSettled(Items.move, { scope, params });

    return scope.getState(Items.$ids).join('');
  };

  return { Items, scope, move };
};

describe('move', () => {
  test('to: позиция в списке без самого экземпляра', async () => {
    const { move } = letters();

    expect(await move({ id: 'a', to: 2 })).toBe('bcad');
    expect(await move({ id: 'd', to: 0 })).toBe('dbca');
    expect(await move({ id: 'b', to: 3 })).toBe('dcab');
  });

  test('to за пределами списка — в начало или в конец', async () => {
    const { move } = letters();

    expect(await move({ id: 'b', to: 100 })).toBe('acdb');
    expect(await move({ id: 'b', to: -5 })).toBe('bacd');
    expect(await move({ id: 'c', to: Number.NaN })).toBe('cbad');
  });

  test('before и after', async () => {
    const { move } = letters();

    expect(await move({ id: 'd', before: 'b' })).toBe('adbc');
    expect(await move({ id: 'a', after: 'c' })).toBe('dbca');
    expect(await move({ id: 'a', after: 'd' })).toBe('dabc');
  });

  test('id и ориентир принимают алиас', async () => {
    const { move } = letters();

    expect(await move({ id: 'first', to: 3 })).toBe('bcda');
    expect(await move({ id: 'd', before: 'first' })).toBe('bcda');
    expect(await move({ id: 'b', after: 'first' })).toBe('cdab');
  });

  test('перестановка на своё место ничего не меняет', async () => {
    const { Items, scope, move } = letters();
    const before = scope.getState(Items.$state);

    await move({ id: 'b', to: 1 });
    await move({ id: 'b', after: 'a' });
    await move({ id: 'b', before: 'c' });
    await move({ id: 'b', before: 'b' });

    expect(scope.getState(Items.$state)).toBe(before);
  });

  test('экземпляры при перестановке не меняются', async () => {
    const { Items, scope, move } = letters();
    const before = scope.getState(Items.$instances);

    await move({ id: 'a', to: 3 });

    expect(scope.getState(Items.$instances)).toBe(before);
  });

  test('отсутствующий экземпляр или ориентир сообщается в missed', async () => {
    const { Items, scope, move } = letters();
    const missed: unknown[] = [];
    createWatch({ unit: Items.missed, scope, fn: fact => missed.push(fact) });

    expect(await move({ id: 'nope', to: 0 })).toBe('abcd');
    expect(await move({ id: 'a', before: 'nope' })).toBe('abcd');
    expect(missed).toEqual([
      { action: 'move', ids: ['nope'] },
      { action: 'move', ids: ['nope'] },
    ]);
  });

  test('порядок детей в связи следует порядку модели', async () => {
    const Lists = collection({ name: uniq('lists'), defaults: { title: '' } });
    const Cards = collection({ name: uniq('cards'), defaults: { listId: '' } });
    const cards = child({ parent: Lists, children: Cards, key: 'listId' });
    const scope = fork({
      values: [
        [Lists.$state, collectionState({ l: { title: '' }, m: { title: '' } })],
        [
          Cards.$state,
          collectionState({
            c1: { listId: 'l' },
            x: { listId: 'm' },
            c2: { listId: 'l' },
            c3: { listId: 'l' },
          }),
        ],
      ],
    });

    await allSettled(Cards.move, { scope, params: { id: 'c3', before: 'c1' } });

    expect(scope.getState(cards.$idsByParent)).toEqual({
      l: ['c3', 'c1', 'c2'],
      m: ['x'],
    });
  });
});

describe('lens.sortBy', () => {
  test('упорядочивает выборку; равные остаются в порядке модели', async () => {
    const { Items, scope } = letters();
    const sorted = lens(Items).sortBy((a, b) => a.n - b.n);

    expect(scope.getState(sorted.$ids)).toEqual(['b', 'd', 'c', 'a']);
    expect(scope.getState(sorted.$items).map(item => item.n)).toEqual([
      1, 1, 2, 3,
    ]);
    // Модель не меняется.
    expect(scope.getState(Items.$ids)).toEqual(['a', 'b', 'c', 'd']);
  });

  test('следит за изменениями и сочетается с where, first и last', async () => {
    const { Items, scope } = letters();
    const sorted = lens(Items)
      .where(item => item.n < 3)
      .sortBy((a, b) => b.n - a.n);
    const top = sorted.first();
    const bottom = sorted.last();

    expect(scope.getState(sorted.$ids)).toEqual(['c', 'b', 'd']);

    await allSettled(Items.update, {
      scope,
      params: { id: 'd', data: { n: 2.5 } },
    });

    expect(scope.getState(sorted.$ids)).toEqual(['d', 'c', 'b']);
    expect(scope.getState(top.$ids)).toEqual(['d']);
    expect(scope.getState(bottom.$ids)).toEqual(['b']);
  });

  test('стор не обновляется, пока порядок тот же', async () => {
    const { Items, scope } = letters();
    const sorted = lens(Items).sortBy((a, b) => a.n - b.n);
    const before = scope.getState(sorted.$ids);

    await allSettled(Items.update, {
      scope,
      params: { id: 'a', data: { n: 10 } },
    });

    expect(scope.getState(sorted.$ids)).toBe(before);
  });

  test('запись через отсортированную линзу попадает в выбранное', async () => {
    const { Items, scope } = letters();
    const smallest = lens(Items)
      .sortBy((a, b) => a.n - b.n)
      .first();

    await allSettled(smallest.delete, { scope });

    expect(scope.getState(Items.$ids)).toEqual(['a', 'c', 'd']);
  });
});
