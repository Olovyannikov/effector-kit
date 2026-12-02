import { allSettled, fork, type Scope } from 'effector';
import { describe, expect, test } from 'vitest';

import { child, model, ref, union } from '../lib';

interface Todo {
  title: string;
}

interface Subtask {
  todoId: string;
  title: string;
  done: boolean;
}

const createTodos = (name: string) => {
  const Todos = model({
    name: `${name}-todos`,
    defaults: { title: '' } as Todo,
  });
  const Subtasks = model({
    name: `${name}-subtasks`,
    defaults: { todoId: '', title: '', done: false } as Subtask,
    events: {
      toggled: subtask => ({ ...subtask, done: !subtask.done }),
    },
  });
  const subtasks = child({ parent: Todos, model: Subtasks, key: 'todoId' });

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
  const Counters = model({
    name: `${name}-counters`,
    defaults: { count: 0 } as Counter,
  });
  const Dashboards = model({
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
  const Adults = model({
    name: `${name}-adults`,
    defaults: { name: '', passport: '' } as Adult,
  });
  const Kids = model({
    name: `${name}-kids`,
    defaults: { name: '', age: 5 } as Kid,
  });
  const passengers = union({ adult: Adults, kid: Kids });

  type Passenger = { kind: 'adult'; id: string } | { kind: 'kid'; id: string };

  const Bookings = model({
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
