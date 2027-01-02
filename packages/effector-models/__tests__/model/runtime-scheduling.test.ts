import { allSettled, createEffect, createStore, fork, sample } from 'effector';
import { expect, test } from 'vitest';
import { model, spawn, type Context } from '../../lib';

// Each created event starts a separate effect in the same graph traversal.
const rows = Array.from({ length: 1200 }, (_, n) => ({
  id: String(n),
  payload: { n },
}));

test('functional addFx allocates one id per row in delivery order', async () => {
  const source = model({ n: 0 }).instances;
  const mirror = model(
    ({ created }: Context<{ n: number }>) => ({
      n: createStore(0).on(created, (_, row) => row.n),
    }),
    { createId: String },
  ).instances;
  sample({
    clock: source.created,
    fn: ({ state }) => ({ payload: state }),
    target: mirror.addFx,
  });
  const $results = createStore<string[][]>([]).on(
    mirror.addFx.doneData,
    (results, ids) => [...results, ids],
  );
  const $failures = createStore(0).on(mirror.addFx.fail, n => n + 1);
  const scope = fork();
  await allSettled(source.create, { scope, params: rows });

  expect(scope.getState($failures)).toBe(0);
  expect(scope.getState(mirror.addFx.inFlight)).toBe(0);
  expect(scope.getState($results)).toEqual(rows.map((_, i) => [String(i + 1)]));
  expect(scope.getState(mirror.$items)).toEqual(rows.map(row => row.payload));
}, 15000);

test('spawn completes every call from a large batch and releases its instances', async () => {
  const source = model({ n: 0 }).instances;
  const Tasks = model(() => ({ runFx: createEffect((n: number) => n) }));
  const runFx = spawn(Tasks.runFx);
  sample({ clock: source.created, fn: ({ state }) => state.n, target: runFx });
  const $results = createStore<number[]>([]).on(runFx.doneData, (results, n) =>
    results.concat(n),
  );
  const $failures = createStore(0).on(runFx.fail, n => n + 1);
  const scope = fork();
  await allSettled(source.create, { scope, params: rows });

  expect(scope.getState($failures)).toBe(0);
  expect(scope.getState(runFx.inFlight)).toBe(0);
  expect(scope.getState($results).toSorted((a, b) => a - b)).toEqual(
    rows.map(row => row.payload.n),
  );
  expect(scope.getState(Tasks.instances.$ids)).toEqual([]);
}, 15000);
