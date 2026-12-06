import {
  allSettled,
  createEvent,
  createWatch,
  fork,
  sample,
  serialize,
} from 'effector';
import { describe, expect, expectTypeOf, test } from 'vitest';

import { child, collection, collectionState, lens } from '../lib';

let counter = 0;

const createTodos = () => {
  const Todos = collection({
    name: `lens-todos-${counter++}`,
    defaults: { title: '', completed: false, priority: 0 },
    events: {
      toggled: todo => ({ ...todo, completed: !todo.completed }),
      renamed: (todo, title: string) => ({ ...todo, title }),
    },
  });

  return Todos;
};

const seed = async (Todos: ReturnType<typeof createTodos>) => {
  const scope = fork();

  await allSettled(Todos.create, {
    scope,
    params: [
      { id: 'a', data: { title: 'A', completed: true, priority: 2 } },
      { id: 'b', data: { title: 'B', priority: 1 } },
      { id: 'c', data: { title: 'C', completed: true, priority: 3 } },
    ],
  });

  return scope;
};

describe('lens', () => {
  test('сторы выборки: id, экземпляры, количество', async () => {
    const Todos = createTodos();
    const completed = lens(Todos).where(todo => todo.completed);
    const scope = await seed(Todos);

    expect(scope.getState(completed.$ids)).toEqual(['a', 'c']);
    expect(scope.getState(completed.$items).map(todo => todo.title)).toEqual([
      'A',
      'C',
    ]);
    expect(scope.getState(completed.$count)).toBe(2);
    expect(scope.getState(lens(Todos).$ids)).toEqual(['a', 'b', 'c']);
  });

  test('delete и update действуют на выбранное в момент записи', async () => {
    const Todos = createTodos();
    const all = lens(Todos);
    const completed = all.where(todo => todo.completed);
    const scope = await seed(Todos);

    await allSettled(all.where(todo => !todo.completed).update, {
      scope,
      params: { priority: 9 },
    });
    expect(scope.getState(Todos.$instances).b?.priority).toBe(9);
    expect(scope.getState(Todos.$instances).a?.priority).toBe(2);

    await allSettled(completed.update, {
      scope,
      params: todo => ({ ...todo, priority: todo.priority * 10 }),
    });
    expect(scope.getState(Todos.$instances)).toMatchObject({
      a: { priority: 20 },
      c: { priority: 30 },
    });

    await allSettled(completed.delete, { scope });
    expect(scope.getState(Todos.$ids)).toEqual(['b']);

    // выборка пуста — ничего не происходит
    const before = scope.getState(Todos.$state);

    await allSettled(completed.delete, { scope });
    await allSettled(completed.update, { scope, params: { priority: 0 } });
    expect(scope.getState(Todos.$state)).toBe(before);
  });

  test('события экземпляра применяются к каждому выбранному', async () => {
    const Todos = createTodos();
    const completed = lens(Todos).where(todo => todo.completed);
    const scope = await seed(Todos);

    expectTypeOf(completed.events.toggled).toEqualTypeOf(createEvent<void>());
    expectTypeOf(completed.events.renamed).toEqualTypeOf(createEvent<string>());

    await allSettled(completed.events.renamed, { scope, params: 'Done' });
    await allSettled(completed.events.toggled, { scope });

    expect(scope.getState(Todos.$instances)).toMatchObject({
      a: { title: 'Done', completed: false },
      b: { title: 'B', completed: false },
      c: { title: 'Done', completed: false },
    });
  });

  test('field: значения поля, set и over', async () => {
    const Todos = createTodos();
    const done = lens(Todos).field('completed');
    const priority = lens(Todos)
      .where(todo => todo.completed)
      .field('priority');
    const scope = await seed(Todos);

    expect(scope.getState(priority.$values)).toEqual([2, 3]);
    expectTypeOf(done.set).toEqualTypeOf(createEvent<boolean>());

    await allSettled(priority.over, { scope, params: value => value + 1 });
    expect(scope.getState(priority.$values)).toEqual([3, 4]);

    await allSettled(done.set, { scope, params: true });
    expect(scope.getState(done.$values)).toEqual([true, true, true]);
    expect(scope.getState(priority.$values)).toEqual([3, 1, 4]);
  });

  test('only, first, last и их композиция', async () => {
    const Todos = createTodos();
    const all = lens(Todos);
    const scope = await seed(Todos);

    expect(scope.getState(all.only(['c', 'a', 'missing']).$ids)).toEqual([
      'a',
      'c',
    ]);
    expect(scope.getState(all.first().$ids)).toEqual(['a']);
    expect(scope.getState(all.last().$ids)).toEqual(['c']);
    expect(
      scope.getState(all.where(todo => !todo.completed).first().$ids),
    ).toEqual(['b']);
    // сначала первый, потом условие: первый не подходит — выборка пуста
    expect(
      scope.getState(all.first().where(todo => !todo.completed).$ids),
    ).toEqual([]);

    await allSettled(all.where(todo => todo.completed).last().delete, {
      scope,
    });
    expect(scope.getState(Todos.$ids)).toEqual(['a', 'b']);
  });

  test('сторы не обновляются, пока выборка по сути та же', async () => {
    const Todos = createTodos();
    const completed = lens(Todos).where(todo => todo.completed);
    const scope = await seed(Todos);
    const titles = completed.field('title');
    const updates = { ids: 0, items: 0, values: 0 };

    // производный стор считается в scope при первом чтении
    scope.getState(completed.$ids);
    scope.getState(completed.$items);
    scope.getState(titles.$values);

    createWatch({
      unit: completed.$ids.updates,
      scope,
      fn: () => updates.ids++,
    });
    createWatch({
      unit: completed.$items.updates,
      scope,
      fn: () => updates.items++,
    });
    createWatch({
      unit: titles.$values.updates,
      scope,
      fn: () => updates.values++,
    });

    // чужой экземпляр
    await allSettled(Todos.events.renamed, {
      scope,
      params: { id: 'b', payload: 'Other' },
    });
    expect(updates).toEqual({ ids: 0, items: 0, values: 0 });

    // свой экземпляр, другое поле: id те же, экземпляр новый, заголовки те же
    await allSettled(Todos.update, {
      scope,
      params: { id: 'a', data: { priority: 7 } },
    });
    expect(updates).toEqual({ ids: 0, items: 1, values: 0 });

    await allSettled(Todos.events.toggled, { scope, params: { id: 'b' } });
    expect(updates).toEqual({ ids: 1, items: 2, values: 1 });
  });

  test('команды линзы в одном такте не теряются и видят результат друг друга', async () => {
    const Todos = createTodos();
    const all = lens(Todos);
    const completed = all.where(todo => todo.completed);
    const go = createEvent();

    sample({
      clock: go,
      target: [
        // отметить все, затем удалить отмеченные: удалится всё
        all.field('completed').set.prepend(() => true),
        completed
          .field('priority')
          .over.prepend(() => (value: number) => value + 1),
        completed
          .field('priority')
          .over.prepend(() => (value: number) => value + 1),
        // Все цели — через prepend: Effector доставляет вызовы по числу шагов до стора,
        // и у целей одного `target` оно должно совпадать, чтобы порядок сохранился.
        completed.where(todo => todo.priority > 3).delete.prepend(() => {}),
      ],
    });

    const scope = await seed(Todos);

    await allSettled(go, { scope });

    // приоритеты 2,1,3 → +2 → 4,3,5; удалены те, что больше 3
    expect(scope.getState(Todos.$instances)).toEqual({
      b: { title: 'B', completed: true, priority: 3 },
    });
  });

  test('факты и связи работают: applied, deleted, каскад', async () => {
    const Todos = createTodos();
    const Subtasks = collection({
      name: `lens-subtasks-${counter++}`,
      defaults: { todoId: '' },
    });
    child({ parent: Todos, children: Subtasks, key: 'todoId' });

    const completed = lens(Todos).where(todo => todo.completed);
    const scope = await seed(Todos);
    const applied: string[] = [];
    const deleted: string[][] = [];

    createWatch({
      unit: Todos.applied,
      scope,
      fn: fact => applied.push(`${fact.action}:${fact.changes.length}`),
    });
    createWatch({ unit: Todos.deleted, scope, fn: ids => deleted.push(ids) });
    await allSettled(Subtasks.create, {
      scope,
      params: [
        { id: 'a1', data: { todoId: 'a' } },
        { id: 'b1', data: { todoId: 'b' } },
      ],
    });

    await allSettled(completed.events.renamed, { scope, params: 'X' });
    await allSettled(completed.delete, { scope });

    expect(applied).toEqual(['renamed:2']);
    expect(deleted).toEqual([['a', 'c']]);
    expect(scope.getState(Subtasks.$ids)).toEqual(['b1']);
  });

  test('сторы линзы выводятся из состояния модели и переживают гидрацию', async () => {
    const Todos = createTodos();
    const completed = lens(Todos).where(todo => todo.completed);
    const server = await seed(Todos);
    const client = fork({ values: serialize(server) });
    const seeded = fork({
      values: [
        [
          Todos.$state,
          collectionState({ x: { title: 'X', completed: true, priority: 0 } }),
        ],
      ],
    });

    expect(client.getState(completed.$ids)).toEqual(['a', 'c']);
    expect(seeded.getState(completed.$ids)).toEqual(['x']);
    // сторы линзы не добавляют ничего в сериализацию
    expect(Object.keys(serialize(server))).toHaveLength(1);
  });
});
