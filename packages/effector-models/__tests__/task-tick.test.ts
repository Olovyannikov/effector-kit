import {
  allSettled,
  createEffect,
  createEvent,
  createWatch,
  fork,
  sample,
} from 'effector';
import { expect, test } from 'vitest';

import { model, task } from '../lib';

test('несколько start в одном такте: каждый экземпляр запускается, повтор — нет', async () => {
  const Notes = model({ name: 'task-tick', defaults: { title: '' } });
  const seen: string[] = [];
  const fx = createEffect((id: string) => {
    seen.push(id);
  });
  const save = task(Notes, { effect: fx, map: ({ id }) => id });
  const all = createEvent();

  sample({
    clock: all,
    target: [
      save.start.prepend(() => ({ id: 'a' })),
      save.start.prepend(() => ({ id: 'b' })),
      save.start.prepend(() => ({ id: 'a' })),
    ],
  });

  const scope = fork({
    handlers: [
      [
        fx,
        async (id: string) => {
          seen.push(id);
          await new Promise(resolve => setTimeout(resolve, 5));
        },
      ],
    ],
  });

  await allSettled(Notes.create, { scope, params: [{ id: 'a' }, { id: 'b' }] });
  await allSettled(all, { scope });

  expect(seen).toEqual(['a', 'b']);
});

test('несколько завершений и удалений в одном такте не теряются', async () => {
  const Notes = model({ name: 'task-tick-2', defaults: { title: '' } });
  // Синхронный эффект: все запуски завершаются в том же такте.
  const fx = createEffect((id: string) => id);
  const save = task(Notes, { effect: fx, map: ({ id }) => id });
  const hang = task(Notes, {
    effect: createEffect<string, void>(() => new Promise<void>(() => {})),
    map: ({ id }) => id,
  });
  const all = createEvent();
  const deleteAll = createEvent();

  sample({
    clock: all,
    target: [
      save.start.prepend(() => ({ id: 'a' })),
      save.start.prepend(() => ({ id: 'b' })),
      save.start.prepend(() => ({ id: 'c' })),
    ],
  });
  sample({
    clock: deleteAll,
    target: [
      Notes.delete.prepend(() => 'a'),
      Notes.delete.prepend(() => 'b'),
      Notes.delete.prepend(() => 'c'),
    ],
  });

  const scope = fork();
  const done: string[] = [];

  createWatch({ unit: save.done, scope, fn: ({ id }) => done.push(id) });

  await allSettled(Notes.create, {
    scope,
    params: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
  });
  await allSettled(all, { scope });

  // Порядок выполнения эффектов одного такта не гарантирован.
  expect(done.sort()).toEqual(['a', 'b', 'c']);
  expect(scope.getState(save.$pending)).toEqual({});

  for (const id of ['a', 'b', 'c']) {
    void allSettled(hang.start, { scope, params: { id } });
  }

  await new Promise(resolve => setTimeout(resolve, 0));
  expect(scope.getState(hang.$pending)).toEqual({ a: true, b: true, c: true });

  void allSettled(deleteAll, { scope });
  await new Promise(resolve => setTimeout(resolve, 0));

  expect(scope.getState(hang.$pending)).toEqual({});
});
