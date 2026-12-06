import {
  allSettled,
  createEvent,
  createStore,
  createWatch,
  fork,
  sample,
} from 'effector';
import { describe, expect, expectTypeOf, test } from 'vitest';

import { child, collection, collectionState, lens } from '../lib';

let counter = 0;
const uniq = (name: string) => `ls-${name}-${counter++}`;

type Filter = 'all' | 'active' | 'done';

function setup() {
  const Todos = collection({
    name: uniq('todos'),
    defaults: { title: '', done: false },
    events: {
      toggled: todo => ({ ...todo, done: !todo.done }),
      renamed: (todo, title: string) => ({ ...todo, title }),
    },
  });
  const Subtasks = collection({
    name: uniq('subtasks'),
    defaults: { todoId: '', done: false },
  });
  const subtasks = child({ parent: Todos, children: Subtasks, key: 'todoId' });
  const $filter = createStore<Filter>('all', { name: uniq('filter') });
  const filterChanged = createEvent<Filter>();
  $filter.on(filterChanged, (_, filter) => filter);

  const visible = lens(Todos).where(
    $filter,
    (todo, filter) =>
      filter === 'all' || (filter === 'done' ? todo.done : !todo.done),
  );
  const scope = fork({
    values: [
      [
        Todos.$state,
        collectionState({
          a: { title: 'A', done: false },
          b: { title: 'B', done: true },
          c: { title: 'C', done: false },
        }),
      ],
      [
        Subtasks.$state,
        collectionState({
          s1: { todoId: 'a', done: true },
          s2: { todoId: 'a', done: true },
          s3: { todoId: 'c', done: false },
        }),
      ],
    ],
  });

  return { Todos, Subtasks, subtasks, $filter, filterChanged, visible, scope };
}

describe('where с источником: чтение', () => {
  test('выборка зависит от стора и следит за ним', async () => {
    const { filterChanged, visible, scope } = setup();

    expect(scope.getState(visible.$ids)).toEqual(['a', 'b', 'c']);

    await allSettled(filterChanged, { scope, params: 'active' });
    expect(scope.getState(visible.$ids)).toEqual(['a', 'c']);
    expect(scope.getState(visible.$count)).toBe(2);

    await allSettled(filterChanged, { scope, params: 'done' });
    expect(scope.getState(visible.$items)).toEqual([
      { title: 'B', done: true },
    ]);
  });

  test('следит и за моделью', async () => {
    const { Todos, filterChanged, visible, scope } = setup();
    await allSettled(filterChanged, { scope, params: 'done' });

    await allSettled(Todos.events.toggled, { scope, params: { id: 'a' } });

    expect(scope.getState(visible.$ids)).toEqual(['a', 'b']);
  });

  test('источник — объект со сторами; условие видит другую модель', async () => {
    const { Todos, Subtasks, subtasks, scope } = setup();
    const finished = lens(Todos).where(
      { byTodo: subtasks.$idsByParent, items: Subtasks.$instances },
      (_, { byTodo, items }, id) => {
        const own = byTodo[id] ?? [];

        return own.length > 0 && own.every(subtask => items[subtask]?.done);
      },
    );

    expect(scope.getState(finished.$ids)).toEqual(['a']);

    await allSettled(Subtasks.update, {
      scope,
      params: { id: 's3', data: { done: true } },
    });

    expect(scope.getState(finished.$ids)).toEqual(['a', 'c']);
  });

  test('шаги с источниками и без сочетаются; у каждого шага свой источник', async () => {
    const { Todos, $filter, filterChanged, scope } = setup();
    const $query = createStore('', { name: uniq('query') });
    const queryChanged = createEvent<string>();
    $query.on(queryChanged, (_, query) => query);
    const found = lens(Todos)
      .where($filter, (todo, filter) => filter === 'all' || !todo.done)
      .where(todo => todo.title !== 'A')
      .where($query, (todo, query) => todo.title.includes(query))
      .last();

    expect(scope.getState(found.$ids)).toEqual(['c']);

    await allSettled(queryChanged, { scope, params: 'B' });
    expect(scope.getState(found.$ids)).toEqual(['b']);

    await allSettled(filterChanged, { scope, params: 'active' });
    expect(scope.getState(found.$ids)).toEqual([]);
  });

  test('sortBy с источником: порядок из стора', async () => {
    const { Todos, scope } = setup();
    const $descending = createStore(false, { name: uniq('desc') });
    const flipped = createEvent();
    $descending.on(flipped, value => !value);
    const sorted = lens(Todos).sortBy($descending, (a, b, descending) =>
      descending
        ? b.title.localeCompare(a.title)
        : a.title.localeCompare(b.title),
    );

    expect(scope.getState(sorted.$ids)).toEqual(['a', 'b', 'c']);

    await allSettled(flipped, { scope });

    expect(scope.getState(sorted.$ids)).toEqual(['c', 'b', 'a']);
  });

  test('типы: значение источника выводится', () => {
    const { Todos, $filter } = setup();
    const $limit = createStore(1);

    lens(Todos).where($filter, (_, filter) => {
      expectTypeOf(filter).toEqualTypeOf<Filter>();

      return true;
    });
    lens(Todos).where({ filter: $filter, limit: $limit }, (_, source, id) => {
      expectTypeOf(source).toEqualTypeOf<{ filter: Filter; limit: number }>();
      expectTypeOf(id).toEqualTypeOf<string>();

      return true;
    });
  });
});

describe('where с источником: запись', () => {
  test('delete, update, события экземпляра и field пишут в выбранное сейчас', async () => {
    const { Todos, filterChanged, visible, scope } = setup();
    await allSettled(filterChanged, { scope, params: 'active' });

    await allSettled(visible.events.renamed, { scope, params: 'x' });
    expect(scope.getState(Todos.$instances)).toMatchObject({
      a: { title: 'x' },
      b: { title: 'B' },
      c: { title: 'x' },
    });

    await allSettled(visible.field('title').over, {
      scope,
      params: (title: string) => `${title}!`,
    });
    expect(scope.getState(Todos.$instances).c?.title).toBe('x!');

    await allSettled(visible.update, { scope, params: { title: 'y' } });
    expect(scope.getState(Todos.$instances).a?.title).toBe('y');

    await allSettled(visible.delete, { scope });
    expect(scope.getState(Todos.$ids)).toEqual(['b']);
  });

  test('запись видит источник, изменённый раньше в том же такте', async () => {
    const { Todos, filterChanged, visible, scope } = setup();
    const doneCleared = createEvent();
    sample({
      clock: doneCleared,
      fn: () => 'done' as const,
      target: filterChanged,
    });
    sample({ clock: filterChanged, target: visible.delete });

    await allSettled(doneCleared, { scope });

    expect(scope.getState(Todos.$ids)).toEqual(['a', 'c']);
  });

  test('факты приходят как от обычной записи', async () => {
    const { Todos, visible, filterChanged, scope } = setup();
    const facts: unknown[] = [];
    createWatch({ unit: Todos.deleted, scope, fn: ids => facts.push(ids) });
    createWatch({
      unit: Todos.applied,
      scope,
      fn: fact => facts.push(fact.action),
    });
    await allSettled(filterChanged, { scope, params: 'done' });

    await allSettled(visible.events.toggled, { scope });
    await allSettled(filterChanged, { scope, params: 'active' });
    await allSettled(visible.delete, { scope });

    expect(facts).toEqual(['toggled', ['a', 'b', 'c']]);
  });

  test('как у sample с source: два вызова одного события за такт — применяется последний', async () => {
    const { Todos, visible, scope } = setup();
    const started = createEvent();
    sample({
      clock: started,
      target: [
        visible.events.renamed.prepend(() => 'first'),
        visible.events.renamed.prepend(() => 'second'),
      ],
    });
    const applied: unknown[] = [];
    createWatch({
      unit: Todos.applied,
      scope,
      fn: fact => applied.push(fact.action),
    });

    await allSettled(started, { scope });

    expect(scope.getState(Todos.$instances).a?.title).toBe('second');
    expect(applied).toEqual(['renamed']);
  });
});
