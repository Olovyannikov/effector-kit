import { allSettled, fork, type Scope } from 'effector';
import { describe, expect, test } from 'vitest';
import {
  $draft,
  allToggled,
  completedCleared,
  draftChanged,
  draftSubmitted,
  todoModel,
} from './index';

async function addTodo(scope: Scope, title: string) {
  await allSettled(draftChanged, { scope, params: title });
  await allSettled(draftSubmitted, { scope });
}

function todos(scope: Scope) {
  return Object.entries(scope.getState(todoModel.$instances)).map(
    ([id, todo]) => ({
      id,
      title: todo.title,
      completed: todo.completed,
      subtasks: Object.values(
        Object.values(todo['~children'] ?? {})[0] ?? {},
      ).map((subtask: any) => subtask.title),
    }),
  );
}

describe('todo list model', () => {
  test('creates todos from the draft and resets it', async () => {
    const scope = fork();

    await addTodo(scope, '  Write docs ');
    await addTodo(scope, '   ');

    expect(todos(scope)).toMatchObject([
      { title: 'Write docs', completed: false },
    ]);
    expect(scope.getState($draft)).toBe('   ');
  });

  test('toggles all todos and clears completed through lenses', async () => {
    const scope = fork();

    await addTodo(scope, 'A');
    await addTodo(scope, 'B');
    const [first] = todos(scope);

    await allSettled(todoModel.lens.ids(first!.id).toggled.target(), { scope });
    await allSettled(completedCleared, { scope });
    expect(todos(scope).map(todo => todo.title)).toEqual(['B']);

    await allSettled(allToggled, { scope, params: true });
    expect(todos(scope)).toMatchObject([{ title: 'B', completed: true }]);
  });

  test('keeps subtasks isolated per todo', async () => {
    const scope = fork();

    await addTodo(scope, 'A');
    await addTodo(scope, 'B');
    const [a, b] = todos(scope);

    await allSettled(todoModel.lens.ids(a!.id).subtaskAdded.target(), {
      scope,
      params: 'a-1',
    });
    await allSettled(todoModel.lens.ids(a!.id).subtaskAdded.target(), {
      scope,
      params: 'a-2',
    });
    await allSettled(todoModel.lens.ids(b!.id).subtaskAdded.target(), {
      scope,
      params: 'b-1',
    });

    expect(todos(scope).map(todo => todo.subtasks)).toEqual([
      ['a-1', 'a-2'],
      ['b-1'],
    ]);
  });
});
