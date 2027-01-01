import {
  allSettled,
  combine,
  createEvent,
  createStore,
  fork,
  sample,
} from 'effector';
import { expect, test, vi } from 'vitest';
import { child, model, normalize, union } from '../../lib';

test('a large batch can drive one addFx per row without losing ids or effects', async () => {
  const source = model({ n: 0 }).instances;
  const mirror = model({ n: 0 }, {}, { createId: String }).instances;
  const $count = createStore(0).on(mirror.created, n => n + 1);
  const $done = createStore(0).on(
    mirror.addFx.done,
    (count, { params, result }) => {
      if (!params || !('payload' in params) || params.payload?.n === undefined)
        return count;
      return result.length === 1 && result[0] === String(params.payload.n + 1)
        ? count + 1
        : count;
    },
  );
  const $failures = createStore(0).on(mirror.addFx.fail, n => n + 1);
  sample({
    clock: source.created,
    fn: ({ state }) => ({ payload: state }),
    target: mirror.addFx,
  });
  const scope = fork();
  const inputs = Array.from({ length: 2500 }, (_, n) => ({
    id: String(n),
    payload: { n },
  }));
  await allSettled(source.create, { scope, params: inputs });
  expect(scope.getState($failures)).toBe(0);
  expect(scope.getState(mirror.addFx.inFlight)).toBe(0);
  expect(scope.getState($count)).toBe(inputs.length);
  expect(scope.getState($done)).toBe(inputs.length);
  expect(scope.getState(mirror.$state)).toEqual(
    Object.fromEntries(
      inputs.map(({ payload }, i) => [String(i + 1), payload]),
    ),
  );
}, 15000);

test('addFx commits synchronously and reports its ids asynchronously', async () => {
  const rows = model({ n: 1 }, {}, { createId: String }).instances;
  const $seen = createStore<string[]>([]);
  sample({
    clock: rows.addFx.doneData,
    source: rows.$ids,
    batch: false,
    target: $seen,
  });
  const scope = fork();
  const completion = allSettled(rows.addFx, { scope, params: [{}, {}] });
  expect(scope.getState(rows.$ids)).toEqual(['1', '2']);
  expect(scope.getState(rows.addFx.pending)).toBe(true);
  expect(scope.getState($seen)).toEqual([]);

  expect(await completion).toEqual({ status: 'done', value: ['1', '2'] });
  expect(scope.getState(rows.addFx.pending)).toBe(false);
  expect(scope.getState($seen)).toEqual(['1', '2']);
});

test.each(['create', 'delete'])(
  'rename follows %s when mirroring events',
  async first => {
    const rows = model({ n: 0 }).instances;
    const mirror = model({ n: 0 }).instances;
    const $log = createStore<string[]>([])
      .on(rows.created, (xs, x) => xs.concat('+' + x.id))
      .on(rows.renamed, (xs, { from, to }) => xs.concat(from + '->' + to))
      .on(rows.deleted, (xs, x) => xs.concat('-' + x.id));
    sample({
      clock: rows.created,
      fn: x => ({ id: x.id, payload: x.state }),
      target: mirror.create,
    });
    sample({ clock: rows.renamed, target: mirror.rename });
    sample({ clock: rows.deleted, fn: x => x.id, target: mirror.delete });
    const changeRequested = createEvent();
    const rename = rows.rename.prepend<void>(() => ({ from: 'a', to: 'b' }));
    const change =
      first === 'create'
        ? rows.create.prepend<void>(() => ({ id: 'a', payload: { n: 1 } }))
        : rows.delete.prepend<void>(() => 'b');
    sample({ clock: changeRequested, target: [change, rename] });
    const initial = { a: { n: 1 }, b: { n: 2 } };
    const scope = fork({
      values:
        first === 'create' ? [] : [rows.seed(initial), mirror.seed(initial)],
    });
    await allSettled(changeRequested, { scope });
    expect(scope.getState($log)).toEqual([
      first === 'create' ? '+a' : '-b',
      'a->b',
    ]);
    expect(scope.getState(mirror.$state)).toEqual({ b: { n: 1 } });
    expect(scope.getState(rows.$state)).toEqual(scope.getState(mirror.$state));
  },
);

test.each(['set', 'normalize'])(
  '%s closes the old selection before opening the new one',
  async kind => {
    const Tasks = model({ title: '' });
    const rows = Tasks.instances;
    const doc = normalize(Tasks, {});
    const $first = combine([rows.$ids], ([ids]) => ids[0] ?? null);
    const bound = rows.at($first).instance;
    const $log = createStore<string[]>([])
      .on(bound.created, (xs, x) => xs.concat('+' + x?.title))
      .on(bound.deleted, (xs, x) => xs.concat('-' + x.title));
    const scope = fork({ values: [rows.seed({ a: { title: 'a' } })] });
    if (kind === 'set')
      await allSettled(rows.set, {
        scope,
        params: [{ id: 'b', payload: { title: 'b' } }],
      });
    else
      await allSettled(doc.set, { scope, params: [{ id: 'b', title: 'b' }] });
    expect(scope.getState($log)).toEqual(['-a', '+b']);
    expect(scope.getState(bound.$state)).toEqual({ title: 'b' });
  },
);

test('union skips unrelated selectors and still routes cascades and duplicate bindings', async () => {
  const A = model({ n: 1 }),
    B = model({ n: 0 }),
    C = model({ parent: '' });
  child({ parent: A, children: C, field: 'parent' });
  const group = union({ a: A, b: B, c: C });
  const readId = vi.fn((id: string) => id);
  const $idB = createStore('x').map(readId);
  const $removed = createStore(0).on(
    B.instances.at($idB).instance.deleted,
    n => n + 1,
  );
  const $id = A.instances.$ids.map(ids => ids[0] ?? null);
  for (const key of ['a', $id, $id])
    $removed.on(C.instances.at(key).instance.deleted, n => n + 1);
  const scope = fork({
    values: [
      A.instances.seed({ a: { n: 1 } }),
      C.instances.seed({ a: { parent: 'a' } }),
    ],
  });
  readId.mockClear();
  await allSettled(group.instances.delete, {
    scope,
    params: { kind: 'a', id: 'a' },
  });
  expect(readId).not.toHaveBeenCalled();
  // The same selector returns the same event, so the second reducer replaces the first.
  expect(scope.getState($removed)).toBe(2);
  expect(scope.getState(C.instances.$ids)).toEqual([]);
});

test('a command triggered by renamed follows the new selection', async () => {
  const rows = model({ n: 0 }).instances;
  const $id = createStore('a').on(rows.renamed, (_, { to }) => to);
  const bound = rows.at($id).instance;
  sample({ clock: rows.renamed, target: bound.delete });
  const scope = fork({ values: [rows.seed({ a: { n: 1 } })] });
  await allSettled(rows.rename, { scope, params: { from: 'a', to: 'b' } });
  expect(scope.getState($id)).toBe('b');
  expect(scope.getState(rows.$ids)).toEqual([]);
});

test('local lifecycle bindings stay in their scope and survive disposal in another fork', async () => {
  const rows = model({ n: 0 }).instances;
  const readers = model(({ id }) => {
    const $id = createStore(id, { serialize: 'ignore' });
    const bound = rows.at($id).instance;
    const $count = createStore(0, { serialize: 'ignore' })
      .on(bound.created, n => n + 1)
      .on(bound.deleted, n => n + 1);
    return { count: $count };
  }).instances;
  const left = fork();
  const right = fork();
  for (const scope of [left, right]) {
    await allSettled(readers.create, { scope, params: { id: 'a' } });
  }
  await allSettled(rows.create, { scope: left, params: { id: 'a' } });
  await allSettled(rows.clear, { scope: left });
  expect(left.getState(readers.$state).a?.count).toBe(2);
  expect(right.getState(readers.$state).a?.count).toBe(0);
  await allSettled(readers.delete, { scope: left, params: 'a' });
  await allSettled(rows.create, { scope: right, params: { id: 'a' } });
  expect(right.getState(readers.$state).a?.count).toBe(1);
});
