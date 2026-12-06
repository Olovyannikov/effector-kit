import { allSettled, createEvent, createWatch, fork, sample } from 'effector';
import { describe, expect, test } from 'vitest';

import { child, collection, collectionState, ref } from '../lib';

let counter = 0;
const uniq = (name: string) => `cs-${name}-${counter++}`;

const todos = () =>
  collection({
    name: uniq('todos'),
    defaults: { title: '', done: false },
    events: { toggled: todo => ({ ...todo, done: !todo.done }) },
  });

function watch(
  target: ReturnType<typeof todos>,
  scope: ReturnType<typeof fork>,
) {
  const facts: [string, unknown][] = [];

  createWatch({
    unit: target.created,
    scope,
    fn: ids => facts.push(['created', ids]),
  });
  createWatch({
    unit: target.deleted,
    scope,
    fn: ids => facts.push(['deleted', ids]),
  });

  return facts;
}

describe('created', () => {
  test('create сообщает о новых id; замена существующего экземпляра — нет', async () => {
    const Todos = todos();
    const scope = fork();
    const facts = watch(Todos, scope);

    await allSettled(Todos.create, {
      scope,
      params: [{ id: 'a' }, { id: 'b' }],
    });
    await allSettled(Todos.create, {
      scope,
      params: [{ id: 'a', data: { title: 'again' } }, { id: 'c' }],
    });

    expect(facts).toEqual([
      ['created', ['a', 'b']],
      ['created', ['c']],
    ]);
  });

  test('upsert сообщает только о созданных', async () => {
    const Todos = todos();
    const scope = fork({
      values: [
        [Todos.$state, collectionState({ a: { title: 'A', done: false } })],
      ],
    });
    const facts = watch(Todos, scope);

    await allSettled(Todos.upsert, {
      scope,
      params: [{ id: 'a', data: { done: true } }, { id: 'b' }],
    });
    await allSettled(Todos.upsert, { scope, params: { id: 'a' } });

    expect(facts).toEqual([['created', ['b']]]);
  });

  test('autoCreate: первая запись сообщает и created, и applied', async () => {
    const Forms = collection({
      name: uniq('forms'),
      defaults: { value: '' },
      autoCreate: true,
    });
    const scope = fork();
    const facts: unknown[] = [];
    createWatch({ unit: Forms.created, scope, fn: ids => facts.push(ids) });
    createWatch({
      unit: Forms.applied,
      scope,
      fn: fact => facts.push(fact.action),
    });

    await allSettled(Forms.update, {
      scope,
      params: { id: 'x', data: { value: '1' } },
    });
    await allSettled(Forms.update, {
      scope,
      params: { id: 'x', data: { value: '2' } },
    });

    expect(facts).toHaveLength(3);
    expect(facts).toContainEqual(['x']);
    expect(facts.filter(fact => fact === 'update')).toHaveLength(2);
  });

  test('несколько create в одном такте — факт на каждый', async () => {
    const Todos = todos();
    const scope = fork();
    const facts = watch(Todos, scope);
    const started = createEvent();
    sample({
      clock: started,
      target: [
        Todos.create.prepend(() => ({ id: 'a' })),
        Todos.create.prepend(() => ({ id: 'b' })),
      ],
    });

    await allSettled(started, { scope });

    expect(facts).toEqual([
      ['created', ['a']],
      ['created', ['b']],
    ]);
  });

  test('update, rename и события экземпляра created не дают', async () => {
    const Todos = todos();
    const scope = fork({
      values: [
        [Todos.$state, collectionState({ a: { title: 'A', done: false } })],
      ],
    });
    const facts = watch(Todos, scope);

    await allSettled(Todos.update, {
      scope,
      params: { id: 'a', data: { title: 'B' } },
    });
    await allSettled(Todos.events.toggled, { scope, params: { id: 'a' } });
    await allSettled(Todos.rename, { scope, params: { from: 'a', to: 'z' } });

    expect(facts).toEqual([]);
  });
});

describe('set', () => {
  test('удаляет пропавшие, создаёт новые, заменяет оставшиеся; порядок — порядок списка', async () => {
    const Todos = todos();
    const scope = fork({
      values: [
        [
          Todos.$state,
          collectionState({
            a: { title: 'A', done: true },
            b: { title: 'B', done: false },
          }),
        ],
      ],
    });
    const facts = watch(Todos, scope);

    await allSettled(Todos.set, {
      scope,
      params: [
        { id: 'c', data: { title: 'C' } },
        { id: 'a', data: { title: 'A2' } },
      ],
    });

    expect(scope.getState(Todos.$ids)).toEqual(['c', 'a']);
    expect(scope.getState(Todos.$instances)).toEqual({
      c: { title: 'C', done: false },
      // Замена, а не дополнение: `done` вернулся к значению по умолчанию.
      a: { title: 'A2', done: false },
    });
    expect(facts).toHaveLength(2);
    expect(facts).toContainEqual(['created', ['c']]);
    expect(facts).toContainEqual(['deleted', ['b']]);
  });

  test('экземпляр с теми же значениями сохраняет ссылку', async () => {
    const Todos = todos();
    const scope = fork({
      values: [
        [
          Todos.$state,
          collectionState({
            a: { title: 'A', done: false },
            b: { title: 'B', done: false },
          }),
        ],
      ],
    });
    const before = scope.getState(Todos.$instances);

    await allSettled(Todos.set, {
      scope,
      params: [
        { id: 'a', data: { title: 'A' } },
        { id: 'b', data: { title: 'B2' } },
      ],
    });

    const after = scope.getState(Todos.$instances);
    expect(after.a).toBe(before.a);
    expect(after.b).not.toBe(before.b);
  });

  test('тот же список ничего не меняет: ни сторов, ни фактов', async () => {
    const Todos = todos();
    const scope = fork({
      values: [
        [Todos.$state, collectionState({ a: { title: 'A', done: false } })],
      ],
    });
    const facts = watch(Todos, scope);
    const before = scope.getState(Todos.$state);

    await allSettled(Todos.set, {
      scope,
      params: [{ id: 'a', data: { title: 'A' } }],
    });

    expect(scope.getState(Todos.$state)).toBe(before);
    expect(facts).toEqual([]);
  });

  test('пустой список очищает модель; в deleted — id и алиасы', async () => {
    const Todos = todos();
    const scope = fork({
      values: [
        [
          Todos.$state,
          collectionState({ a: { title: 'A', done: false } }, { draft: 'a' }),
        ],
      ],
    });
    const facts = watch(Todos, scope);

    await allSettled(Todos.set, { scope, params: [] });

    expect(scope.getState(Todos.$state)).toEqual({
      ids: [],
      instances: {},
      aliases: {},
    });
    expect(facts).toEqual([['deleted', ['a', 'draft']]]);
  });

  test('алиас оставшегося экземпляра живёт; настоящий id вытесняет алиас с тем же именем', async () => {
    const Todos = todos();
    const scope = fork({
      values: [
        [
          Todos.$state,
          collectionState(
            { a: { title: 'A', done: false } },
            { keep: 'a', taken: 'a' },
          ),
        ],
      ],
    });

    await allSettled(Todos.set, {
      scope,
      params: [{ id: 'a', data: { title: 'A' } }, { id: 'taken' }],
    });

    expect(scope.getState(Todos.$aliases)).toEqual({ keep: 'a' });
    expect(scope.getState(Todos.$ids)).toEqual(['a', 'taken']);
  });

  test('ссылки на оставшиеся экземпляры сохраняются, на пропавшие — вычищаются', async () => {
    const Counters = collection({ name: uniq('counters'), defaults: { n: 0 } });
    const Boards = collection({
      name: uniq('boards'),
      defaults: { selected: [] as string[], pinned: null as string | null },
    });
    ref({ from: Boards, field: 'selected', to: Counters });
    ref({ from: Boards, field: 'pinned', to: Counters });
    const scope = fork({
      values: [
        [Counters.$state, collectionState({ a: { n: 1 }, b: { n: 2 } })],
        [
          Boards.$state,
          collectionState({ main: { selected: ['a', 'b'], pinned: 'a' } }),
        ],
      ],
    });

    await allSettled(Counters.set, {
      scope,
      params: [
        { id: 'a', data: { n: 10 } },
        { id: 'c', data: { n: 3 } },
      ],
    });

    expect(scope.getState(Boards.$instances).main).toEqual({
      selected: ['a'],
      pinned: 'a',
    });
  });

  test('дети пропавших родителей удаляются, дети оставшихся — нет', async () => {
    const Lists = collection({ name: uniq('lists'), defaults: { title: '' } });
    const Cards = collection({ name: uniq('cards'), defaults: { listId: '' } });
    child({ parent: Lists, children: Cards, key: 'listId' });
    const scope = fork({
      values: [
        [
          Lists.$state,
          collectionState({ todo: { title: 'Todo' }, done: { title: 'Done' } }),
        ],
        [
          Cards.$state,
          collectionState({ c1: { listId: 'todo' }, c2: { listId: 'done' } }),
        ],
      ],
    });

    await allSettled(Lists.set, {
      scope,
      params: [{ id: 'todo', data: { title: 'Todo!' } }],
    });

    expect(scope.getState(Cards.$ids)).toEqual(['c1']);
  });

  test('дерево: узел из списка, чей родитель пропал, удаляется и созданным не считается', async () => {
    const Nodes = collection({
      name: uniq('nodes'),
      defaults: { parentId: null as string | null },
    });
    child({ parent: Nodes, children: Nodes, key: 'parentId' });
    const scope = fork({
      values: [[Nodes.$state, collectionState({ root: { parentId: null } })]],
    });
    const created: string[][] = [];
    createWatch({ unit: Nodes.created, scope, fn: ids => created.push(ids) });

    await allSettled(Nodes.set, {
      scope,
      params: [{ id: 'other' }, { id: 'orphan', data: { parentId: 'root' } }],
    });

    expect(scope.getState(Nodes.$ids)).toEqual(['other']);
    expect(created).toEqual([['other']]);
  });

  test('повтор id в списке: последнее значение на первом месте', async () => {
    const Todos = todos();
    const scope = fork();

    await allSettled(Todos.set, {
      scope,
      params: [
        { id: 'a', data: { title: '1' } },
        { id: 'b' },
        { id: 'a', data: { title: '2' } },
      ],
    });

    expect(scope.getState(Todos.$ids)).toEqual(['a', 'b']);
    expect(scope.getState(Todos.$instances).a?.title).toBe('2');
  });
});
