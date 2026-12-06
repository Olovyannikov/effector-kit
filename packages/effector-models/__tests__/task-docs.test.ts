import { allSettled, createEffect, createEvent, fork, sample } from 'effector';
import { expect, test } from 'vitest';

import { model, modelState, task } from '../lib';

// Пример из руководства («Когда подходит»): логика фабрики, записанная для коллекции.
test('эффекты экземпляров через задачи: параллельно и независимо', async () => {
  const submit = createEvent<string>();
  const reset = createEvent<string>();
  const finish: Record<string, () => void> = {};
  const submitFx = createEffect(
    (id: string) => new Promise<void>(resolve => (finish[id] = resolve)),
  );
  const unsubmitFx = createEffect((_id: string) => {});

  const Items = model({
    name: 'task-docs-items',
    defaults: { submitted: false },
  });

  const submitting = task(Items, { effect: submitFx, map: ({ id }) => id });
  const unsubmitting = task(Items, { effect: unsubmitFx, map: ({ id }) => id });

  sample({ clock: submit, fn: id => ({ id }), target: submitting.start });
  sample({ clock: reset, fn: id => ({ id }), target: unsubmitting.start });
  sample({
    clock: submitting.done,
    fn: ({ id }) => ({ id, data: { submitted: true } }),
    target: Items.update,
  });
  sample({
    clock: unsubmitting.done,
    fn: ({ id }) => ({ id, data: { submitted: false } }),
    target: Items.update,
  });

  const scope = fork({
    values: [
      [
        Items.$state,
        modelState({ a: { submitted: false }, b: { submitted: false } }),
      ],
    ],
  });
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  const submitted = () =>
    Object.fromEntries(
      Object.entries(scope.getState(Items.$instances)).map(([id, item]) => [
        id,
        item.submitted,
      ]),
    );

  void allSettled(submit, { scope, params: 'a' });
  void allSettled(submit, { scope, params: 'b' });
  await tick();
  expect(scope.getState(submitting.$pending)).toEqual({ a: true, b: true });

  // Второй экземпляр завершился раньше первого — они не ждут друг друга.
  finish['b']!();
  await tick();
  expect(submitted()).toEqual({ a: false, b: true });
  expect(scope.getState(submitting.$pending)).toEqual({ a: true });

  finish['a']!();
  await allSettled(scope);
  await allSettled(reset, { scope, params: 'b' });
  expect(submitted()).toEqual({ a: true, b: false });
});
