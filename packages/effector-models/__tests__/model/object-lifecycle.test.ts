import {
  allSettled,
  combine,
  createEffect,
  createEvent,
  createStore,
  fork,
  launch,
  sample,
} from 'effector';
import { expect, test, vi } from 'vitest';
import { child, model } from '../../lib';

test.each(['create', 'delete'])(
  'a batch %s publishes every row before the next command reports the same id',
  async first => {
    const rows = model({ n: 0 }).instances;
    const mirror = model({ n: 0 }).instances;
    const $events = createStore<string[]>([])
      .on(rows.created, (log, { id }) => [...log, '+' + id])
      .on(rows.deleted, (log, { id }) => [...log, '-' + id]);
    sample({
      clock: rows.created,
      fn: ({ id, state }) => ({ id, payload: state }),
      target: mirror.create,
    });
    sample({ clock: rows.deleted, fn: ({ id }) => id, target: mirror.delete });

    const go = createEvent();
    const initial = { a: { n: 1 }, b: { n: 2 } };
    sample({
      clock: go,
      target:
        first === 'create'
          ? [
              rows.create.prepend<void>(() => [{ id: 'a' }, { id: 'b' }]),
              rows.delete.prepend<void>(() => 'b'),
            ]
          : [
              rows.delete.prepend<void>(() => ['a', 'b']),
              rows.create.prepend<void>(() => ({ id: 'b', payload: { n: 3 } })),
            ],
    });
    const scope = fork({
      values:
        first === 'create' ? [] : [rows.seed(initial), mirror.seed(initial)],
    });
    await allSettled(go, { scope });
    expect(scope.getState($events)).toEqual(
      first === 'create' ? ['+a', '+b', '-b'] : ['-a', '-b', '+b'],
    );
    expect(scope.getState(mirror.$state)).toEqual(scope.getState(rows.$state));
  },
);

test.each(['static', 'store', 'first', 'combined', 'late'])(
  'a %s binding reports creation before deletion in the same tick',
  async kind => {
    const rows = model({ n: 0 }).instances;
    const $late = createStore<string | null>(null);
    function selection() {
      if (kind === 'static') return 'a';
      if (kind === 'store') return createStore('a');
      if (kind === 'first') return rows.$ids.map(ids => ids[0] ?? null);
      if (kind === 'combined')
        return combine([rows.$ids], ([ids]) => ids[0] ?? null);
      return $late;
    }
    const bound = rows.at(selection()).instance;
    const $events = createStore<string[]>([])
      .on(bound.created, (log, payload) => [...log, '+' + payload?.n])
      .on(bound.deleted, (log, state) => [...log, '-' + state.n]);
    if (kind === 'late') {
      const $first = combine([rows.$ids], ([ids]) => ids[0] ?? null);
      $late.on($first, (_, id) => id);
    }
    const go = createEvent();
    sample({
      clock: go,
      target: [
        rows.create.prepend<void>(() => ({ id: 'a', payload: { n: 1 } })),
        rows.delete.prepend<void>(() => 'a'),
      ],
    });
    const scope = fork();
    await allSettled(go, { scope });
    expect(scope.getState($events)).toEqual(['+1', '-1']);
    expect(scope.getState(rows.$ids)).toEqual([]);
  },
);

test('a cascade publishes deletions in the order of writes across models', async () => {
  const root = model({ parent: '' });
  const branch = model({ parent: '' });
  const leaf = model({ parent: '' });
  const tip = model({ parent: '' });
  child({ parent: root, children: branch, field: 'parent' });
  child({ parent: branch, children: leaf, field: 'parent' });
  child({ parent: leaf, children: tip, field: 'parent' });
  const levels = [root, branch, leaf, tip];
  const $deleted = createStore<string[]>([]);
  for (const level of levels) {
    $deleted.on(level.instances.deleted, (log, row) => [...log, row.id]);
  }
  const scope = fork({
    values: levels.map((level, index) =>
      level.instances.seed({ [index]: { parent: String(index - 1) } }),
    ),
  });
  await allSettled(root.instances.clear, { scope });
  expect(scope.getState($deleted)).toEqual(['0', '1', '2', '3']);
});

test('each row reaches a sample with a source in its own scope', async () => {
  const rows = model({ n: 0 }).instances;
  const $owner = createStore('');
  const $seen = createStore<string[]>([]).on(
    sample({
      clock: rows.created,
      source: $owner,
      fn: (owner, { id }) => owner + id,
    }),
    (log, value) => [...log, value],
  );
  const left = fork({ values: [[$owner, 'a']] });
  const right = fork({ values: [[$owner, 'b']] });
  const dispatchFx = createEffect(() => {
    for (const scope of [left, right]) {
      launch({
        scope,
        target: rows.create,
        params: [{ id: '1' }, { id: '2' }],
        defer: true,
      });
    }
  });
  expect((await allSettled(dispatchFx, { scope: fork() })).status).toBe('done');
  expect(left.getState($seen)).toEqual(['a1', 'a2']);
  expect(right.getState($seen)).toEqual(['b1', 'b2']);
});

test('many deliveries in one tick publish every event without stack overflow', async () => {
  const rows = model({ n: 0 }).instances;
  const $count = createStore(0)
    .on(rows.created, n => n + 1)
    .on(rows.deleted, n => n + 1);
  const go = createEvent();
  const add = rows.create.prepend<void>(() => ({ id: 'a' }));
  const remove = rows.delete.prepend<void>(() => 'a');
  const count = 2500;
  sample({
    clock: go,
    target: Array.from({ length: count }, (_, i) => (i % 2 ? remove : add)),
  });
  const scope = fork();
  const report = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await allSettled(go, { scope });
    expect(scope.getState($count)).toBe(count);
    expect(report).not.toHaveBeenCalled();
  } finally {
    report.mockRestore();
  }
  expect(scope.getState(rows.$ids)).toEqual([]);
});
