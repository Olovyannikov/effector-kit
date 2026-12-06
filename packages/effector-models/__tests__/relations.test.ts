import { allSettled, fork, serialize, type Scope } from 'effector';
import { describe, expect, test } from 'vitest';

import { child, collection, collectionState, ref, union } from '../lib';

interface Todo {
  title: string;
}

interface Subtask {
  todoId: string;
  title: string;
  done: boolean;
}

const createTodos = (name: string) => {
  const Todos = collection({
    name: `${name}-todos`,
    defaults: { title: '' } as Todo,
  });
  const Subtasks = collection({
    name: `${name}-subtasks`,
    defaults: { todoId: '', title: '', done: false } as Subtask,
    events: {
      toggled: subtask => ({ ...subtask, done: !subtask.done }),
    },
  });
  const subtasks = child({ parent: Todos, children: Subtasks, key: 'todoId' });

  return { Todos, Subtasks, subtasks };
};

const seedTodos = async ({
  Todos,
  Subtasks,
}: ReturnType<typeof createTodos>) => {
  const scope = fork();

  await allSettled(Todos.create, {
    scope,
    params: [
      { id: 'a', data: { title: 'A' } },
      { id: 'b', data: { title: 'B' } },
    ],
  });
  await allSettled(Subtasks.create, {
    scope,
    params: [
      { id: 'a1', data: { todoId: 'a', title: 'a1' } },
      { id: 'b1', data: { todoId: 'b', title: 'b1' } },
      { id: 'a2', data: { todoId: 'a', title: 'a2' } },
    ],
  });

  return scope;
};

describe('child', () => {
  test('индекс детей по родителю в порядке создания', async () => {
    const todos = createTodos('index');
    const scope = await seedTodos(todos);

    expect(scope.getState(todos.subtasks.$idsByParent)).toEqual({
      a: ['a1', 'a2'],
      b: ['b1'],
    });
  });

  test('удаление родителя удаляет только его детей', async () => {
    const todos = createTodos('cascade');
    const scope = await seedTodos(todos);

    await allSettled(todos.Todos.delete, { scope, params: 'a' });

    expect(Object.keys(scope.getState(todos.Subtasks.$instances))).toEqual([
      'b1',
    ]);
  });

  test('clear родителя удаляет всех детей', async () => {
    const todos = createTodos('clear');
    const scope = await seedTodos(todos);

    await allSettled(todos.Todos.clear, { scope });

    expect(scope.getState(todos.Subtasks.$instances)).toEqual({});
  });

  test('переименование родителя переносит детей', async () => {
    const todos = createTodos('rename');
    const scope = await seedTodos(todos);

    await allSettled(todos.Todos.rename, {
      scope,
      params: { from: 'a', to: 'server-a' },
    });

    expect(scope.getState(todos.subtasks.$idsByParent)).toEqual({
      'server-a': ['a1', 'a2'],
      b: ['b1'],
    });
  });

  test('запись в ребёнка не меняет экземпляры других детей', async () => {
    const todos = createTodos('identity');
    const scope = await seedTodos(todos);
    const before = scope.getState(todos.Subtasks.$instances);

    await allSettled(todos.Subtasks.events.toggled, {
      scope,
      params: { id: 'a1' },
    });

    const after = scope.getState(todos.Subtasks.$instances);

    expect(after['a1']).toMatchObject({ done: true });
    expect(after['a2']).toBe(before['a2']);
    expect(after['b1']).toBe(before['b1']);
  });
});

interface Counter {
  count: number;
}

interface Dashboard {
  selected: string[];
  pinned: string | null;
}

const createDashboards = (name: string) => {
  const Counters = collection({
    name: `${name}-counters`,
    defaults: { count: 0 } as Counter,
  });
  const Dashboards = collection({
    name: `${name}-dashboards`,
    defaults: { selected: [], pinned: null } as Dashboard,
  });

  ref({ from: Dashboards, field: 'selected', to: Counters });
  ref({ from: Dashboards, field: 'pinned', to: Counters });

  return { Counters, Dashboards };
};

const seedDashboards = async ({
  Counters,
  Dashboards,
}: ReturnType<typeof createDashboards>): Promise<Scope> => {
  const scope = fork();

  await allSettled(Counters.create, {
    scope,
    params: [{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }],
  });
  await allSettled(Dashboards.create, {
    scope,
    params: [
      { id: 'd1', data: { selected: ['c1', 'c2'], pinned: 'c1' } },
      { id: 'd2', data: { selected: ['c3'], pinned: 'c3' } },
    ],
  });

  return scope;
};

describe('ref', () => {
  test('удалённый экземпляр пропадает из списков и одиночных ссылок', async () => {
    const dashboards = createDashboards('delete');
    const scope = await seedDashboards(dashboards);
    const before = scope.getState(dashboards.Dashboards.$instances);

    await allSettled(dashboards.Counters.delete, { scope, params: 'c1' });

    const after = scope.getState(dashboards.Dashboards.$instances);

    expect(after['d1']).toEqual({ selected: ['c2'], pinned: null });
    // Экземпляр без ссылок на удалённое сохраняет ссылку.
    expect(after['d2']).toBe(before['d2']);
  });

  test('переименованный экземпляр переносится в ссылках', async () => {
    const dashboards = createDashboards('rename');
    const scope = await seedDashboards(dashboards);

    await allSettled(dashboards.Counters.rename, {
      scope,
      params: { from: 'c3', to: 'server-c3' },
    });

    expect(scope.getState(dashboards.Dashboards.$instances)['d2']).toEqual({
      selected: ['server-c3'],
      pinned: 'server-c3',
    });
  });

  test('clear целевой модели очищает все ссылки', async () => {
    const dashboards = createDashboards('clear');
    const scope = await seedDashboards(dashboards);

    await allSettled(dashboards.Counters.clear, { scope });

    expect(scope.getState(dashboards.Dashboards.$instances)).toEqual({
      d1: { selected: [], pinned: null },
      d2: { selected: [], pinned: null },
    });
  });
});

interface Adult {
  name: string;
  passport: string;
}

interface Kid {
  name: string;
  age: number;
}

const createBooking = (name: string) => {
  const Adults = collection({
    name: `${name}-adults`,
    defaults: { name: '', passport: '' } as Adult,
  });
  const Kids = collection({
    name: `${name}-kids`,
    defaults: { name: '', age: 5 } as Kid,
  });
  const passengers = union({ adult: Adults, kid: Kids });

  type Passenger = { kind: 'adult'; id: string } | { kind: 'kid'; id: string };

  const Bookings = collection({
    name: `${name}-bookings`,
    defaults: { passengers: [] as Passenger[] },
  });

  ref({ from: Bookings, field: 'passengers', to: passengers });

  return { Adults, Kids, passengers, Bookings };
};

describe('union', () => {
  test('экземпляры всех моделей по ключам, delete уходит в свою модель', async () => {
    const booking = createBooking('route');
    const scope = fork();

    await allSettled(booking.Adults.create, { scope, params: { id: 'p1' } });
    await allSettled(booking.Kids.create, {
      scope,
      params: [{ id: 'p1' }, { id: 'p2' }],
    });

    await allSettled(booking.passengers.delete, {
      scope,
      params: [
        { kind: 'kid', id: 'p1' },
        { kind: 'adult', id: 'missing' },
      ],
    });

    expect(scope.getState(booking.passengers.$instances)).toEqual({
      adult: { p1: { name: '', passport: '' } },
      kid: { p2: { name: '', age: 5 } },
    });
  });

  test('ref на объединение различает одинаковые id разных моделей', async () => {
    const booking = createBooking('refs');
    const scope = fork();

    await allSettled(booking.Adults.create, { scope, params: { id: 'p1' } });
    await allSettled(booking.Kids.create, { scope, params: { id: 'p1' } });
    await allSettled(booking.Bookings.create, {
      scope,
      params: {
        id: 'b',
        data: {
          passengers: [
            { kind: 'adult', id: 'p1' },
            { kind: 'kid', id: 'p1' },
          ],
        },
      },
    });

    await allSettled(booking.Kids.delete, { scope, params: 'p1' });

    expect(scope.getState(booking.Bookings.$instances)['b']).toEqual({
      passengers: [{ kind: 'adult', id: 'p1' }],
    });

    await allSettled(booking.Adults.rename, {
      scope,
      params: { from: 'p1', to: 'server-p1' },
    });

    expect(scope.getState(booking.Bookings.$instances)['b']).toEqual({
      passengers: [{ kind: 'adult', id: 'server-p1' }],
    });
  });

  test('create и upsert уходят в свою модель', async () => {
    const booking = createBooking('create');
    const scope = fork();

    await allSettled(booking.passengers.create, {
      scope,
      params: [
        { kind: 'adult', id: 'p1', data: { name: 'Ann' } },
        { kind: 'kid', id: 'p1' },
      ],
    });
    await allSettled(booking.passengers.upsert, {
      scope,
      params: { kind: 'adult', id: 'p1', data: { passport: '42' } },
    });

    expect(scope.getState(booking.passengers.$instances)).toEqual({
      adult: { p1: { name: 'Ann', passport: '42' } },
      kid: { p1: { name: '', age: 5 } },
    });
  });
});

interface Node {
  parentId: string | null;
  title: string;
}

describe('дерево: модель — ребёнок самой себя', () => {
  const createTree = (name: string) => {
    const Nodes = collection({
      name: `${name}-nodes`,
      defaults: { parentId: null, title: '' } as Node,
    });
    const nodes = child({ parent: Nodes, children: Nodes, key: 'parentId' });

    return { Nodes, nodes };
  };

  const seedTree = async ({ Nodes }: ReturnType<typeof createTree>) => {
    const scope = fork();

    // root ─ a ─ a1 ─ a11
    //      └ b
    await allSettled(Nodes.create, {
      scope,
      params: [
        { id: 'root' },
        { id: 'a', data: { parentId: 'root' } },
        { id: 'b', data: { parentId: 'root' } },
        { id: 'a1', data: { parentId: 'a' } },
        { id: 'a11', data: { parentId: 'a1' } },
      ],
    });

    return scope;
  };

  test('индекс детей строится по каждому уровню, корни в него не попадают', async () => {
    const tree = createTree('index');
    const scope = await seedTree(tree);

    expect(scope.getState(tree.nodes.$idsByParent)).toEqual({
      root: ['a', 'b'],
      a: ['a1'],
      a1: ['a11'],
    });
  });

  test('удаление узла удаляет всю его ветку', async () => {
    const tree = createTree('cascade');
    const scope = await seedTree(tree);

    await allSettled(tree.Nodes.delete, { scope, params: 'a' });

    expect(Object.keys(scope.getState(tree.Nodes.$instances))).toEqual([
      'root',
      'b',
    ]);
  });

  test('переименование узла переносит его детей', async () => {
    const tree = createTree('rename');
    const scope = await seedTree(tree);

    await allSettled(tree.Nodes.rename, {
      scope,
      params: { from: 'a', to: 'server-a' },
    });

    expect(scope.getState(tree.nodes.$idsByParent)).toEqual({
      root: ['server-a', 'b'],
      'server-a': ['a1'],
      a1: ['a11'],
    });
  });

  test('clear очищает дерево', async () => {
    const tree = createTree('clear');
    const scope = await seedTree(tree);

    await allSettled(tree.Nodes.clear, { scope });

    expect(scope.getState(tree.Nodes.$instances)).toEqual({});
  });
});

describe('child: совпадающие id в разных моделях', () => {
  test('каскад не уходит глубже одного уровня', async () => {
    const Parents = collection({
      name: 'ids-parents',
      defaults: { title: '' },
    });
    const Kids = collection({ name: 'ids-kids', defaults: { parentId: '' } });

    child({ parent: Parents, children: Kids, key: 'parentId' });

    const scope = fork();

    await allSettled(Parents.create, {
      scope,
      params: [{ id: 'p1' }, { id: 'k1' }],
    });
    await allSettled(Kids.create, {
      scope,
      params: [
        // id ребёнка совпадает с id другого родителя
        { id: 'k1', data: { parentId: 'p1' } },
        { id: 'k2', data: { parentId: 'k1' } },
      ],
    });

    await allSettled(Parents.delete, { scope, params: 'p1' });

    expect(Object.keys(scope.getState(Kids.$instances))).toEqual(['k2']);
  });
});

describe('ref внутри одной модели', () => {
  test('ссылки на экземпляры той же модели чистятся при удалении', async () => {
    const Notes = collection({
      name: 'self-ref-notes',
      defaults: { title: '', related: [] as string[] },
    });

    ref({ from: Notes, field: 'related', to: Notes });

    const scope = fork();

    await allSettled(Notes.create, {
      scope,
      params: [
        { id: 'a', data: { related: ['b', 'c'] } },
        { id: 'b', data: { related: ['a'] } },
        { id: 'c' },
      ],
    });

    await allSettled(Notes.delete, { scope, params: 'b' });

    expect(scope.getState(Notes.$instances)).toEqual({
      a: { title: '', related: ['c'] },
      c: { title: '', related: [] },
    });

    await allSettled(Notes.rename, { scope, params: { from: 'c', to: 'd' } });

    expect(scope.getState(Notes.$instances)).toEqual({
      a: { title: '', related: ['d'] },
      d: { title: '', related: [] },
    });
  });
});

describe('связи и scope', () => {
  test('каскад работает в своём scope и не трогает другой', async () => {
    const todos = createTodos('scopes');
    const first = await seedTodos(todos);
    const second = await seedTodos(todos);

    await allSettled(todos.Todos.delete, { scope: first, params: 'a' });

    expect(Object.keys(first.getState(todos.Subtasks.$instances))).toEqual([
      'b1',
    ]);
    expect(Object.keys(second.getState(todos.Subtasks.$instances))).toEqual([
      'a1',
      'b1',
      'a2',
    ]);
  });

  test('состояние со связями засевается через fork({ values }) и сериализуется', async () => {
    const todos = createTodos('serialize');
    const scope = fork({
      values: [
        [todos.Todos.$state, collectionState({ a: { title: 'A' } })],
        [
          todos.Subtasks.$state,
          collectionState({ a1: { todoId: 'a', title: 'a1', done: false } }),
        ],
      ],
    });

    // Индекс — производный стор: он строится из засеянных данных.
    expect(scope.getState(todos.subtasks.$idsByParent)).toEqual({ a: ['a1'] });

    await allSettled(todos.Todos.delete, { scope, params: 'a' });

    expect(serialize(scope)).toEqual({
      'effector-models:serialize-todos': collectionState({}),
      'effector-models:serialize-subtasks': collectionState({}),
    });
  });
});
