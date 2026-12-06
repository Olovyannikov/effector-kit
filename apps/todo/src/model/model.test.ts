import { allSettled, fork, type Scope } from 'effector';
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

    expect(scope.getState(Todos.$instances)).toEqual({
      'todo-1': { title: 'Write docs', completed: false },
    });
    expect(scope.getState($draft)).toBe('   ');
  });

  test('filters, toggles all and clears completed', async () => {
    const scope = fork();

    await addTodo(scope, 'A');
    await addTodo(scope, 'B');
    await allSettled(Todos.events.toggled, { scope, params: { id: 'todo-1' } });

    expect(scope.getState($counters)).toEqual({
      total: 2,
      completed: 1,
      active: 1,
    });

    await allSettled(filterChanged, { scope, params: 'active' });
    expect(scope.getState($visibleIds)).toEqual(['todo-2']);

    await allSettled(completedCleared, { scope });
    await allSettled(allToggled, { scope, params: true });

    expect(scope.getState(Todos.$instances)).toEqual({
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

    await allSettled(Todos.delete, { scope, params: 'todo-1' });

    expect(Object.keys(scope.getState(Subtasks.$instances))).toEqual([
      'subtask-2',
    ]);
  });
});
