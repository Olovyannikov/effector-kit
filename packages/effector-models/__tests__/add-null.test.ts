import { allSettled, createWatch, fork, serialize } from 'effector';
import { describe, expect, test } from 'vitest';

import { child, collection, collectionState, lens } from '../lib';

let counter = 0;
const uniq = (name: string) => `an-${name}-${counter++}`;

describe('редьюсер возвращает null — экземпляр удаляется', () => {
  function cart() {
    const Lines = collection({
      name: uniq('lines'),
      defaults: { title: '', amount: 1 },
      events: {
        reduced: line =>
          line.amount > 1 ? { ...line, amount: line.amount - 1 } : null,
        renamed: (line, title: string) => ({ ...line, title }),
      },
    });
    const scope = fork({
      values: [
        [
          Lines.$state,
          collectionState(
            { a: { title: 'A', amount: 2 }, b: { title: 'B', amount: 1 } },
            { first: 'a' },
          ),
        ],
      ],
    });
    const facts: [string, unknown][] = [];

    for (const name of ['deleted', 'applied', 'missed'] as const) {
      createWatch({
        unit: Lines[name] as typeof Lines.deleted,
        scope,
        fn: payload => facts.push([name, payload]),
      });
    }

    const reduce = (id: string | string[]) =>
      allSettled(Lines.events.reduced, { scope, params: { id } });

    return { Lines, scope, facts, reduce };
  }

  test('обычная запись, пока редьюсер возвращает состояние; null удаляет', async () => {
    const { Lines, scope, facts, reduce } = cart();

    await reduce('a');
    expect(scope.getState(Lines.$instances).a?.amount).toBe(1);

    await reduce('a');
    expect(scope.getState(Lines.$ids)).toEqual(['b']);
    // Удаление — обычное: с алиасами и фактом `deleted`.
    expect(scope.getState(Lines.$aliases)).toEqual({});
    expect(facts.at(-1)).toEqual(['deleted', ['a', 'first']]);
  });

  test('в одном вызове часть экземпляров меняется, часть удаляется', async () => {
    const { Lines, scope, facts, reduce } = cart();

    await reduce(['a', 'b']);

    expect(scope.getState(Lines.$instances)).toEqual({
      a: { title: 'A', amount: 1 },
    });
    expect(facts).toEqual([
      ['deleted', ['b']],
      [
        'applied',
        {
          action: 'reduced',
          changes: [
            {
              id: 'a',
              prev: { title: 'A', amount: 2 },
              next: { title: 'A', amount: 1 },
            },
          ],
        },
      ],
    ]);
  });

  test('отсутствующий экземпляр по-прежнему уходит в missed', async () => {
    const { facts, reduce } = cart();

    await reduce('nope');

    expect(facts).toEqual([['missed', { action: 'reduced', ids: ['nope'] }]]);
  });

  test('удаление из события каскадно удаляет детей', async () => {
    const Lists = collection({
      name: uniq('lists'),
      defaults: { title: '' },
      events: { archived: () => null },
    });
    const Cards = collection({ name: uniq('cards'), defaults: { listId: '' } });
    child({ parent: Lists, children: Cards, key: 'listId' });
    const scope = fork({
      values: [
        [
          Lists.$state,
          collectionState({ l: { title: 'L' }, m: { title: 'M' } }),
        ],
        [
          Cards.$state,
          collectionState({ c1: { listId: 'l' }, c2: { listId: 'm' } }),
        ],
      ],
    });

    await allSettled(Lists.events.archived, { scope, params: { id: 'l' } });

    expect(scope.getState(Cards.$ids)).toEqual(['c2']);
  });

  test('событие линзы удаляет те выбранные экземпляры, для которых редьюсер вернул null', async () => {
    const { Lines, scope } = cart();

    await allSettled(lens(Lines).events.reduced, { scope });

    expect(scope.getState(Lines.$instances)).toEqual({
      a: { title: 'A', amount: 1 },
    });
  });

  test('autoCreate: null для отсутствующего экземпляра ничего не создаёт', async () => {
    const Drafts = collection({
      name: uniq('drafts'),
      defaults: { amount: 0 },
      autoCreate: true,
      events: {
        reduced: draft =>
          draft.amount > 1 ? { amount: draft.amount - 1 } : null,
      },
    });
    const scope = fork();

    await allSettled(Drafts.events.reduced, { scope, params: { id: 'x' } });

    expect(scope.getState(Drafts.$ids)).toEqual([]);
  });
});

describe('add: модель сама выдаёт id', () => {
  const todos = () =>
    collection({
      name: uniq('todos'),
      defaults: { title: '', done: false },
      createId: index => `todo-${index}`,
    });

  test('id идут по порядку; какие выданы, сообщает created', async () => {
    const Todos = todos();
    const scope = fork();
    const created: string[][] = [];
    createWatch({ unit: Todos.created, scope, fn: ids => created.push(ids) });

    await allSettled(Todos.add, { scope, params: { title: 'A' } });
    await allSettled(Todos.add, {
      scope,
      params: [{ title: 'B' }, { title: 'C' }],
    });
    await allSettled(Todos.add, { scope, params: {} });

    expect(scope.getState(Todos.$instances)).toEqual({
      'todo-1': { title: 'A', done: false },
      'todo-2': { title: 'B', done: false },
      'todo-3': { title: 'C', done: false },
      'todo-4': { title: '', done: false },
    });
    expect(created).toEqual([['todo-1'], ['todo-2', 'todo-3'], ['todo-4']]);
  });

  test('id не повторяются после удаления и очистки', async () => {
    const Todos = todos();
    const scope = fork();
    await allSettled(Todos.add, { scope, params: [{}, {}] });

    await allSettled(Todos.delete, { scope, params: 'todo-2' });
    await allSettled(Todos.add, { scope, params: {} });
    expect(scope.getState(Todos.$ids)).toEqual(['todo-1', 'todo-3']);

    await allSettled(Todos.clear, { scope });
    await allSettled(Todos.add, { scope, params: {} });
    expect(scope.getState(Todos.$ids)).toEqual(['todo-4']);
  });

  test('занятый id пропускается: экземпляр или алиас с таким именем остаются', async () => {
    const Todos = todos();
    const scope = fork({
      values: [
        [
          Todos.$state,
          collectionState(
            { 'todo-1': { title: 'Mine', done: false } },
            { 'todo-2': 'todo-1' },
          ),
        ],
      ],
    });

    await allSettled(Todos.add, { scope, params: { title: 'New' } });

    expect(scope.getState(Todos.$ids)).toEqual(['todo-1', 'todo-3']);
    expect(scope.getState(Todos.$aliases)).toEqual({ 'todo-2': 'todo-1' });
  });

  test('счётчик лежит в состоянии: сериализуется и продолжается в другом scope', async () => {
    const Todos = todos();
    const scope = fork();
    await allSettled(Todos.add, { scope, params: [{}, {}] });
    await allSettled(Todos.delete, { scope, params: 'todo-2' });

    const restored = fork({ values: serialize(scope) });
    await allSettled(Todos.add, { scope: restored, params: {} });

    expect(restored.getState(Todos.$state)).toMatchObject({
      ids: ['todo-1', 'todo-3'],
      lastId: 3,
    });
  });

  test('без add состояние прежнего вида: поля lastId нет', async () => {
    const Todos = todos();
    const scope = fork();

    await allSettled(Todos.create, { scope, params: { id: 'a' } });

    expect(scope.getState(Todos.$state)).toEqual({
      ids: ['a'],
      instances: { a: { title: '', done: false } },
      aliases: {},
    });
  });

  test('по умолчанию id — имя модели и номер', async () => {
    const Notes = collection({ name: 'an-notes', defaults: { text: '' } });
    const scope = fork();

    await allSettled(Notes.add, { scope, params: {} });

    expect(scope.getState(Notes.$ids)).toEqual(['an-notes-1']);
  });
});
