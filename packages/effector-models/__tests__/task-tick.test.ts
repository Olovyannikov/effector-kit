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

test('несколько завершений и остановок в одном такте не теряются', async () => {
  const Notes = model({ name: 'task-tick-2', defaults: { title: '' } });
  // Синхронный эффект: все запуски завершаются в том же такте.
  const fx = createEffect((id: string) => id);
  const save = task(Notes, { effect: fx, map: ({ id }) => id });
  const hang = task(Notes, {
    effect: createEffect(
      (signal: AbortSignal) =>
        new Promise<void>((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('x')));
        }),
    ),
    map: ({ signal }) => signal,
  });
  const all = createEvent();
  const stopAll = createEvent();

  sample({
    clock: all,
    target: [
      save.start.prepend(() => ({ id: 'a' })),
      save.start.prepend(() => ({ id: 'b' })),
      save.start.prepend(() => ({ id: 'c' })),
    ],
  });
  sample({
    clock: stopAll,
    target: [
      hang.abort.prepend(() => 'a'),
      hang.abort.prepend(() => 'b'),
      Notes.delete.prepend(() => 'c'),
    ],
  });

  const scope = fork();
  const done: string[] = [];
  const aborted: string[] = [];

  createWatch({ unit: save.done, scope, fn: ({ id }) => done.push(id) });
  createWatch({ unit: hang.aborted, scope, fn: ids => aborted.push(...ids) });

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
  await allSettled(stopAll, { scope });

  expect(aborted.sort()).toEqual(['a', 'b', 'c']);
  expect(scope.getState(hang.$pending)).toEqual({});
});

test('start со списком: запускается каждый экземпляр, повтор и неизвестный id — нет', async () => {
  const Notes = model({ name: 'task-tick-list', defaults: { title: '' } });
  const seen: { id: string; params: number }[] = [];
  const fx = createEffect(async (call: { id: string; params: number }) => {
    seen.push(call);
    await new Promise(resolve => setTimeout(resolve, 5));
  });
  const save = task(Notes, {
    effect: fx,
    map: ({ id }, params: number) => ({ id, params }),
  });
  const scope = fork();

  await allSettled(Notes.create, { scope, params: [{ id: 'a' }, { id: 'b' }] });

  const settled = allSettled(save.start, {
    scope,
    params: [
      { id: 'a', params: 1 },
      { id: 'b', params: 2 },
      { id: 'a', params: 3 },
      { id: 'nobody', params: 4 },
    ],
  });

  await new Promise(resolve => setTimeout(resolve));
  expect(scope.getState(save.$pending)).toEqual({ a: true, b: true });

  await settled;
  expect(seen).toEqual([
    { id: 'a', params: 1 },
    { id: 'b', params: 2 },
  ]);
  expect(scope.getState(save.$pending)).toEqual({});
});
