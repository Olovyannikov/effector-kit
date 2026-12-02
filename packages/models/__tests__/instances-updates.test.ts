import { allSettled, createEvent, fork, sample } from 'effector';
import { expect, test } from 'vitest';
import { contract, define, model, type TBoolean, type TString } from '../lib';

function createTodoModel() {
  return model({
    contract: contract({
      title: define.store(define.schema<TString>(), ''),
      completed: define.store(define.schema<TBoolean>(), false),
    })(),
    fn: ({ title, completed }) => {
      const toggle = createEvent<void>();

      sample({
        clock: toggle,
        source: completed,
        fn: value => !value,
        target: completed,
      });

      return { title, completed, toggle };
    },
  });
}

test('stores derived from $instances recompute when an instance field changes', async () => {
  const todoModel = createTodoModel();
  const $completedCount = todoModel.$instances.map(
    instances => Object.values(instances).filter(todo => todo.completed).length,
  );
  const scope = fork();

  await allSettled(todoModel.create, {
    scope,
    params: [
      { id: 'a', data: { title: 'A', completed: false } },
      { id: 'b', data: { title: 'B', completed: false } },
    ],
  });

  const before = scope.getState(todoModel.$instances);
  const instanceBefore = before['a'];

  await allSettled(todoModel.lens.ids('a').toggle.target(), { scope });

  const after = scope.getState(todoModel.$instances);

  expect(scope.getState($completedCount)).toBe(1);
  expect(after).not.toBe(before);
  // The instance object keeps its identity: it is the instance context.
  expect(after['a']).toBe(instanceBefore);
  expect(after['b']).toMatchObject({ completed: false });
});
