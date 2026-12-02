import { allSettled, fork, type Scope } from 'effector';
import { describe, expect, test } from 'vitest';
import {
  $counters,
  $rootIds,
  completedCleared,
  todoAdded,
  Todos,
  todos,
} from './index';

const add = (scope: Scope, title: string, parentId: string | null = null) =>
  allSettled(todoAdded, { scope, params: { parentId, title } });

async function seed() {
  const scope = fork();

  // todo-1 ─ todo-2 ─ todo-3
  // todo-4
  await add(scope, 'Trip');
  await add(scope, 'Tickets', 'todo-1');
  await add(scope, 'Choose seats', 'todo-2');
  await add(scope, 'Party');

  return scope;
}

describe('tree todo model', () => {
  test('builds a tree of any depth', async () => {
    const scope = await seed();

    expect(scope.getState($rootIds)).toEqual(['todo-1', 'todo-4']);
    expect(scope.getState(todos.$idsByParent)).toEqual({
      'todo-1': ['todo-2'],
      'todo-2': ['todo-3'],
    });
  });

  test('deleting a todo deletes its whole branch', async () => {
    const scope = await seed();

    await allSettled(Todos.delete, { scope, params: 'todo-1' });

    expect(Object.keys(scope.getState(Todos.$instances))).toEqual(['todo-4']);
  });

  test('clearing completed todos removes their branches', async () => {
    const scope = await seed();

    await allSettled(Todos.events.toggled, { scope, params: { id: 'todo-2' } });
    expect(scope.getState($counters)).toEqual({ total: 4, completed: 1 });

    await allSettled(completedCleared, { scope });

    expect(Object.keys(scope.getState(Todos.$instances))).toEqual([
      'todo-1',
      'todo-4',
    ]);
  });
});
