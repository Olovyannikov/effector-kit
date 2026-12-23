import {
  allSettled,
  createEvent,
  createStore,
  fork,
  sample,
  type Scope,
} from 'effector';
import { describe, expect, test } from 'vitest';
import {
  $counters,
  $draft,
  $visibleIds,
  allToggled,
  completedCleared,
  draftChanged,
  draftSubmitted,
  filterChanged,
  seedValues,
  subtaskAdded,
  Subtasks,
  subtasks,
  Todos,
} from './index';

async function addTodo(scope: Scope, title: string) {
  await allSettled(draftChanged, { scope, params: title });
  await allSettled(draftSubmitted, { scope });
}

describe('todo list model', () => {
  test('creates todos from the draft and resets it', async () => {
    const scope = fork();

    await addTodo(scope, '  Write docs ');
    await addTodo(scope, '   ');

    expect(scope.getState(Todos.instances.$state)).toEqual({
      'todo-1': { title: 'Write docs', completed: false },
    });
    expect(scope.getState($draft)).toBe('   ');
  });

  test('filters, toggles all and clears completed', async () => {
    const scope = fork();

    await addTodo(scope, 'A');
    await addTodo(scope, 'B');
    await allSettled(Todos.toggled, { scope, params: { id: 'todo-1' } });

    expect(scope.getState($counters)).toEqual({
      total: 2,
      completed: 1,
      active: 1,
    });

    await allSettled(filterChanged, { scope, params: 'active' });
    expect(scope.getState($visibleIds)).toEqual(['todo-2']);

    await allSettled(completedCleared, { scope });
    await allSettled(allToggled, { scope, params: true });

    expect(scope.getState(Todos.instances.$state)).toEqual({
      'todo-2': { title: 'B', completed: true },
    });
  });

  test('subtasks belong to their todo and are deleted with it', async () => {
    const scope = fork();

    await addTodo(scope, 'A');
    await addTodo(scope, 'B');
    await allSettled(subtaskAdded, {
      scope,
      params: { todoId: 'todo-1', title: 'a-1' },
    });
    await allSettled(subtaskAdded, {
      scope,
      params: { todoId: 'todo-2', title: 'b-1' },
    });
    await allSettled(subtaskAdded, {
      scope,
      params: { todoId: 'todo-1', title: 'a-2' },
    });

    expect(scope.getState(subtasks.$idsByParent)).toEqual({
      'todo-1': ['subtask-1', 'subtask-3'],
      'todo-2': ['subtask-2'],
    });

    await allSettled(Todos.instances.delete, { scope, params: 'todo-1' });

    expect(Object.keys(scope.getState(Subtasks.instances.$state))).toEqual([
      'subtask-2',
    ]);
  });
});

describe('filters, the draft and the seed', () => {
  test('a filter follows the todos: a completed todo leaves "active" and enters "completed"', async () => {
    const scope = fork();

    await addTodo(scope, 'A');
    await addTodo(scope, 'B');
    await allSettled(filterChanged, { scope, params: 'completed' });
    expect(scope.getState($visibleIds)).toEqual([]);

    await allSettled(Todos.toggled, { scope, params: { id: 'todo-2' } });
    expect(scope.getState($visibleIds)).toEqual(['todo-2']);

    await allSettled(filterChanged, { scope, params: 'active' });
    expect(scope.getState($visibleIds)).toEqual(['todo-1']);

    await allSettled(filterChanged, { scope, params: 'all' });
    expect(scope.getState($visibleIds)).toEqual(['todo-1', 'todo-2']);
  });

  test('a todo created elsewhere does not clear the draft', async () => {
    const scope = fork();

    await allSettled(draftChanged, { scope, params: 'Half-typed' });
    await allSettled(Todos.instances.create, {
      scope,
      params: { id: 'from-server', payload: { title: 'Synced' } },
    });

    expect(scope.getState($draft)).toBe('Half-typed');
  });

  test('the seed is the initial state; added todos get fresh ids', async () => {
    const scope = fork({ values: seedValues });

    expect(scope.getState(Todos.instances.$ids)).toEqual([
      'seed-1',
      'seed-2',
      'seed-3',
    ]);
    expect(scope.getState(subtasks.$idsByParent)['seed-2']).toEqual([
      'seed-2-1',
      'seed-2-2',
    ]);

    await addTodo(scope, 'New');
    expect(scope.getState(Todos.instances.$ids)).toEqual([
      'seed-1',
      'seed-2',
      'seed-3',
      'todo-1',
    ]);
    expect(scope.getState($draft)).toBe('');
  });
});

test('seed is silent and a toggle followed by clearing in one tick removes the correct children', async () => {
  const $creates = createStore(0, { serialize: 'ignore' })
    .on(Todos.instances.created, n => n + 1)
    .on(Subtasks.instances.created, n => n + 1);
  const run = createEvent<boolean>();
  sample({ clock: run, target: [allToggled, completedCleared] });
  const scope = fork({ values: seedValues });
  expect(scope.getState(Todos.instances.$count)).toBe(3);
  expect(scope.getState($creates)).toBe(0);
  await allSettled(run, { scope, params: false });
  expect(scope.getState(Todos.instances.$count)).toBe(3);
  await allSettled(Todos.toggled, { scope, params: { id: 'seed-1' } });
  await allSettled(completedCleared, { scope });
  expect(scope.getState(Subtasks.instances.$count)).toBe(2);
  await allSettled(run, { scope, params: true });
  expect(scope.getState(Todos.instances.$ids)).toEqual([]);
  expect(scope.getState(Subtasks.instances.$ids)).toEqual([]);
  expect(scope.getState(subtasks.$idsByParent)).toEqual({});
});
