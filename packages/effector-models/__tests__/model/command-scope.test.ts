import { test, expect } from 'vitest';
import {
  allSettled,
  combine,
  clearNode,
  createNode,
  createEffect,
  createEvent,
  createStore,
  fork,
  launch,
  sample,
  step,
  withRegion,
} from 'effector';
import { model, child, union } from '../../lib';

const initial = { a: { n: 1 }, b: { n: 2 } };

test('deferred launches in two scopes update both projections and leave both queues usable', async () => {
  const tasks = model({ n: 1 }).instances;
  const notes = model({ title: '' }).instances;
  const $first = combine([tasks.$ids], ([ids]) => ids[0] ?? null);
  const scopes = [fork(), fork()];
  for (const scope of scopes) expect(scope.getState($first)).toBeNull();

  const dispatchFx = createEffect(() => {
    scopes.forEach((scope, index) => {
      launch({
        scope,
        target: tasks.create,
        params: { id: String(index) },
        defer: true,
      });
    });
  });
  expect((await allSettled(dispatchFx, { scope: fork() })).status).toBe('done');

  for (const [index, scope] of scopes.entries()) {
    await allSettled(notes.create, { scope, params: { id: 'note' } });
    expect(scope.getState(notes.$ids)).toEqual(['note']);
    expect(scope.getState(tasks.$ids)).toEqual([String(index)]);
    expect(scope.getState($first)).toBe(String(index));
  }
});

test.each(['delete', 'restore'])(
  'a selection follows a %s in another model',
  async action => {
    const choices = model({ n: 1 }).instances;
    const rows = model({ n: 1 }).instances;
    const $id = combine([choices.$ids], ([ids]) => ids[0] ?? null);
    const $removed = createStore<number[]>([]).on(
      rows.at($id).instance.deleted,
      (list, s) => [...list, s.n],
    );
    const go = createEvent();
    const change =
      action === 'delete'
        ? choices.delete.prepend<void>(() => 'a')
        : choices.restore.prepend<void>(() => ({
            ids: ['b'],
            instances: { b: initial.b },
            lastId: 0,
          }));
    sample({
      clock: go,
      target: [change, rows.delete.prepend<void>(() => 'b')],
    });
    const scope = fork({ values: [choices.seed(initial), rows.seed(initial)] });
    expect(scope.getState($id)).toBe('a');
    await allSettled(go, { scope });
    expect(scope.getState($id)).toBe('b');
    expect(scope.getState($removed)).toEqual([2]);
  },
);

test.each(['before', 'after'])(
  'a writable selector can depend on combine wired %s reading deleted',
  async when => {
    const rows = model({ n: 0 }).instances;
    const $id = createStore<string | null>('a');
    function connect() {
      const $first = combine([rows.$ids], ([ids]) => ids[0] ?? null);
      $id.on($first, (_, id) => id);
      return $first;
    }
    const early = when === 'before' ? connect() : null;
    const first = rows.at($id).instance;
    const $gone = createStore<number[]>([]).on(first.deleted, (xs, row) => [
      ...xs,
      row.n,
    ]);
    const $first = early ?? connect();
    const go = createEvent();
    sample({
      clock: go,
      target: [
        rows.delete.prepend<void>(() => 'a'),
        rows.delete.prepend<void>(() => 'b'),
      ],
    });
    const scope = fork({ values: [rows.seed(initial)] });
    expect(scope.getState($first)).toBe('a');
    await allSettled(go, { scope });
    expect(scope.getState($gone)).toEqual([1, 2]);
  },
);

test.each(['combine', 'map'])(
  'union deletes and cascades share the initial %s selection',
  async kind => {
    const Lists = model({ title: '' });
    const Tasks = model({ list: '', n: 0 });
    child({ parent: Lists, children: Tasks, field: 'list' });
    const group = union({ list: Lists, task: Tasks });
    const rows = Tasks.instances;
    const $first =
      kind === 'combine'
        ? combine([rows.$ids], ([ids]) => ids[0] ?? null)
        : rows.$ids.map(ids => ids[0] ?? null);
    const first = rows.at($first).instance;
    const $removed = createStore<number[]>([]).on(first.deleted, (list, s) => [
      ...list,
      s.n,
    ]);
    const scope = fork({
      values: [
        Lists.instances.seed({
          x: { title: 'x' },
          y: { title: 'y' },
          z: { title: 'z' },
        }),
        rows.seed({
          a: { list: 'x', n: 1 },
          b: { list: 'y', n: 2 },
          c: { list: 'z', n: 3 },
        }),
      ],
    });
    expect(scope.getState(first.$id)).toBe('a');
    await allSettled(group.instances.delete, {
      scope,
      params: [
        { kind: 'list', id: 'y' },
        { kind: 'task', id: 'a' },
      ],
    });
    expect(scope.getState(rows.$ids)).toEqual(['c']);
    expect(scope.getState(first.$id)).toBe('c');
    expect(Object.keys(scope.getState(group.instances.$state).task)).toEqual([
      'c',
    ]);
    expect(scope.getState($removed)).toEqual([1]);
    await allSettled(first.delete, { scope });
    expect(scope.getState($removed)).toEqual([1, 3]);
  },
);

test('disposing the latest reader preserves the previous binding and subsequent commands', async () => {
  const rows = model({ n: 0 }).instances;
  const $first = combine([rows.$ids], ([ids]) => ids[0] ?? null);
  const $removed = createStore<number[]>([]).on(
    rows.at($first).instance.deleted,
    (list, row) => [...list, row.n],
  );
  const readers = model(() => ({
    removed: rows.at($first).instance.deleted,
  })).instances;
  const go = createEvent();
  sample({
    clock: go,
    target: [
      rows.delete.prepend<void>(() => 'a'),
      rows.delete.prepend<void>(() => 'b'),
    ],
  });
  const scope = fork({ values: [rows.seed(initial)] });
  await allSettled(readers.create, { scope, params: { id: 'reader' } });
  expect(scope.getState(readers.$ids)).toEqual(['reader']);
  await allSettled(readers.delete, { scope, params: 'reader' });
  await allSettled(go, { scope });
  expect(scope.getState(rows.$ids)).toEqual([]);
  expect(scope.getState($removed)).toEqual([1, 2]);
});

test('disposing a binding before its deferred command resumes cannot stall the scope', async () => {
  const rows = model({ n: 0 }).instances;
  const region = createNode();
  const local = withRegion(region, () => rows.at('local').instance);
  const dispose = createNode({
    node: [step.run({ fn: () => clearNode(region, { deep: true }) })],
  });
  const a = fork();
  const b = fork();
  const dispatchFx = createEffect(() => {
    launch({ scope: a, target: rows.create, params: { id: 'a' }, defer: true });
    launch({ scope: b, target: local.create, params: {}, defer: true });
    launch({ target: dispose, params: undefined, defer: true });
  });
  expect((await allSettled(dispatchFx, { scope: fork() })).status).toBe('done');
  await allSettled(rows.create, { scope: b, params: { id: 'after' } });
  expect(b.getState(rows.$ids)).toEqual(['after']);
});

test('a command in a second scope cannot overtake its earlier create', async () => {
  const unrelated = model({ n: 1 }).instances;
  const rows = model({ n: 0 }).instances;
  const a = fork();
  const b = fork();
  const $deleted = createStore<string[]>([]).on(rows.deleted, (ids, row) => [
    ...ids,
    row.id,
  ]);
  const remove = createEvent<string>();
  sample({ clock: remove, target: rows.delete });
  const dispatchFx = createEffect(() => {
    launch({
      scope: a,
      target: unrelated.create,
      params: { id: 'a' },
      defer: true,
    });
    launch({ scope: b, target: rows.create, params: { id: 'b' }, defer: true });
    launch({ scope: b, target: remove, params: 'b', defer: true });
  });
  expect((await allSettled(dispatchFx, { scope: fork() })).status).toBe('done');
  expect(a.getState(unrelated.$ids)).toEqual(['a']);
  expect(b.getState(rows.$ids)).toEqual([]);
  expect(b.getState($deleted)).toEqual(['b']);
});

test.each(['cascade', 'union'])(
  '%s reads the selection from before the parent write',
  async kind => {
    const Lists = model({ title: '' });
    const Tasks = model({ parent: '', n: 0 });
    child({ parent: Lists, children: Tasks, field: 'parent' });
    const group = union({ list: Lists, task: Tasks });
    const $id = Lists.instances.$ids.map(ids => ids[0] ?? null);
    const $gone = createStore<number[]>([]).on(
      Tasks.instances.at($id).instance.deleted,
      (list, s) => [...list, s.n],
    );
    const scope = fork({
      values: [
        Lists.instances.seed({ a: { title: 'a' }, b: { title: 'b' } }),
        Tasks.instances.seed({
          a: { parent: 'a', n: 1 },
          b: { parent: 'b', n: 2 },
        }),
      ],
    });
    expect(scope.getState($id)).toBe('a');
    if (kind === 'cascade')
      await allSettled(Lists.instances.delete, { scope, params: 'a' });
    else
      await allSettled(group.instances.delete, {
        scope,
        params: [
          { kind: 'list', id: 'a' },
          { kind: 'task', id: 'b' },
        ],
      });
    expect(scope.getState($id)).toBe('b');
    expect(scope.getState(Tasks.instances.$ids)).toEqual(
      kind === 'cascade' ? ['b'] : [],
    );
    expect(scope.getState($gone)).toEqual([1]);
  },
);
