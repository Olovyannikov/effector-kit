import { allSettled, createEvent, createStore, fork, sample } from 'effector';
import { expect, test } from 'vitest';
import { child, model, normalize, union } from '../lib';

test.each(['shape', 'map'])(
  'selection reads an updated %s in the same tick',
  async kind => {
    const rows = model({ done: false }).instances;
    const change = createEvent();
    const go = createEvent();
    const $done = createStore(false).on(change, () => true);
    const selected =
      kind === 'shape'
        ? rows.filter(
            { done: $done },
            (row, filter) => row.done === filter.done,
          )
        : rows.filter(
            $done.map(done => done),
            (row, done) => row.done === done,
          );
    sample({ clock: go, target: [change, selected.delete] });
    const scope = fork();
    await allSettled(rows.create, {
      scope,
      params: [{ id: 'pending' }, { id: 'done', payload: { done: true } }],
    });
    expect(scope.getState(selected.$ids)).toEqual(['pending']);
    await allSettled(go, { scope });
    expect(scope.getState(rows.$ids)).toEqual(['pending']);
  },
);

test.each(['set', 'upsert', 'bound'] as const)(
  '%s and addressed commands keep delivery order',
  async kind => {
    const Tasks = model({ n: 0 }, { inc: row => ({ n: row.n + 1 }) });
    const rows = Tasks.instances;
    const load = normalize(Tasks, {});
    const put =
      kind === 'bound'
        ? rows.at('j').instance.create.prepend<void>(() => ({ n: 3 }))
        : load[kind].prepend<void>(() => [{ id: 'j', n: 3 }]);
    const inc = Tasks.inc.prepend<void>(() => ({ id: 'j' }));
    const go = createEvent();
    const reverse = createEvent();
    sample({ clock: go, target: [put, inc, inc, inc] });
    sample({ clock: reverse, target: [inc, put] });
    const scope = fork();
    await allSettled(go, { scope });
    expect(scope.getState(rows.$state).j?.n).toBe(6);
    const other = fork();
    await allSettled(reverse, { scope: other });
    expect(other.getState(rows.$state).j?.n).toBe(3);
  },
);

test('a selection sees the preceding bound create', async () => {
  const rows = model({ n: 0 }).instances;
  const go = createEvent<{ n: number }>();
  sample({
    clock: go,
    target: [rows.at('j').instance.create, rows.filter(() => true).delete],
  });
  const scope = fork();
  await allSettled(go, { scope, params: { n: 2 } });
  expect(scope.getState(rows.$ids)).toEqual([]);
});

test('a dynamic binding reports deletion of its previous id once, including batch deletion', async () => {
  const rows = model({ n: 0 }).instances;
  const first = rows.at(rows.$ids.map(ids => ids[0] ?? null)).instance;
  const $removed = createStore<number[]>([]).on(first.deleted, (list, row) => [
    ...list,
    row.n,
  ]);
  const scope = fork();
  await allSettled(rows.create, {
    scope,
    params: [1, 2, 3].map(n => ({ id: String(n), payload: { n } })),
  });
  expect(scope.getState(first.$id)).toBe('1');
  await allSettled(rows.delete, { scope, params: '1' });
  expect(scope.getState(first.$id)).toBe('2');
  await allSettled(rows.clear, { scope });
  expect(scope.getState($removed)).toEqual([1, 2]);
});

test('a dynamic binding can report deletion on the first write to a seeded fork', async () => {
  const rows = model({ n: 1 }).instances;
  const first = rows.at(rows.$ids.map(ids => ids[0] ?? null)).instance;
  const $n = createStore(0).on(first.deleted, (_, row) => row.n);
  const scope = fork({ values: [rows.seed({ a: { n: 2 }, b: { n: 3 } })] });
  await allSettled(rows.delete, { scope, params: 'a' });
  expect(scope.getState($n)).toBe(2);
});

test('each reactive update uses the new filter and the previous command result', async () => {
  const rows = model({ done: false, n: 0 }).instances;
  const change = createEvent();
  const go =
    createEvent<
      (row: { done: boolean; n: number }) => { done: boolean; n: number }
    >();
  const $done = createStore(false).on(change, () => true);
  const selected = rows.filter(
    { done: $done },
    (row, f) => row.done === f.done,
  );
  const clear = rows.filter(row => row.n === 2).delete;
  sample({
    clock: go,
    target: [change, selected.update, selected.update, clear],
  });
  const scope = fork({
    values: [rows.seed({ a: { done: false, n: 0 }, b: { done: true, n: 0 } })],
  });
  expect(scope.getState(selected.$ids)).toEqual(['a']);
  await allSettled(go, { scope, params: row => ({ ...row, n: row.n + 1 }) });
  expect(scope.getState(rows.$ids)).toEqual(['a']);
});

test('a reactive selection allows later samples to see both models after writing', async () => {
  const tasks = model({ n: 1 }).instances;
  const notes = model({ n: 1 }).instances;
  const selected = tasks.filter(createStore(true), (_, active) => active);
  const go = createEvent();
  const $seen = createStore<string[][]>([]);
  sample({ clock: go, target: [selected.delete, notes.clear] });
  sample({ clock: go, source: [tasks.$ids, notes.$ids], target: $seen });
  const scope = fork({
    values: [tasks.seed({ task: { n: 1 } }), notes.seed({ note: { n: 1 } })],
  });
  await allSettled(go, { scope });
  expect(scope.getState($seen)).toEqual([[], []]);
});

test('a bound command follows a new id on the same clock', async () => {
  const rows = model({ n: 0 }).instances;
  const next = createEvent();
  const go = createEvent();
  const $id = createStore('a').on(next, () => 'b');
  const current = rows.at($id.map(id => id)).instance;
  sample({ clock: go, target: [next, current.delete] });
  const scope = fork({ values: [rows.seed({ a: { n: 1 }, b: { n: 2 } })] });
  expect(scope.getState(current.$id)).toBe('a');
  await allSettled(go, { scope });
  expect(scope.getState(rows.$ids)).toEqual(['a']);
});

test.each(['dynamic', 'static'] as const)(
  'two %s deletes each report the id selected before that write',
  async mode => {
    const rows = model({ n: 0 }).instances;
    const first = rows.at(rows.$ids.map(ids => ids[0] ?? null)).instance;
    const $removed = createStore<number[]>([]).on(
      first.deleted,
      (list, row) => [...list, row.n],
    );
    const go = createEvent();
    const commands =
      mode === 'dynamic'
        ? [first.delete, first.delete]
        : [rows.at('a').instance.delete, rows.at('b').instance.delete];
    sample({ clock: go, target: commands });
    const scope = fork({ values: [rows.seed({ a: { n: 1 }, b: { n: 2 } })] });
    expect(scope.getState(first.$id)).toBe('a');
    await allSettled(go, { scope });
    expect(scope.getState(rows.$ids)).toEqual([]);
    expect(scope.getState($removed)).toEqual([1, 2]);
  },
);

test('cascade respects target order across models regardless of registration order', async () => {
  const Parent = model({ name: '' });
  const Children = model({ parent: '' });
  child({ parent: Parent, children: Children, field: 'parent' });
  const put = Children.instances.create.prepend<void>(() => ({
    id: 'c',
    payload: { parent: 'p' },
  }));
  const drop = Parent.instances.delete.prepend<void>(() => 'p');
  const remove = createEvent(),
    replace = createEvent();
  sample({ clock: remove, target: [put, drop] });
  sample({ clock: replace, target: [drop, put] });
  for (const clock of [remove, replace]) {
    const scope = fork({
      values: [Parent.instances.seed({ p: { name: 'parent' } })],
    });
    await allSettled(clock, { scope });
    expect(scope.getState(Children.instances.$ids)).toEqual(
      clock === remove ? [] : ['c'],
    );
  }
});

test('a command delivered both directly and by a nested unbatched sample runs twice', async () => {
  const Tasks = model({ n: 0 }, { inc: row => ({ n: row.n + 1 }) });
  const go = createEvent<{ id: string }>();
  sample({
    clock: Tasks.instances.create,
    fn: () => ({ id: 'a' }),
    target: Tasks.inc,
    batch: false,
  });
  sample({ clock: go, target: [Tasks.instances.create, Tasks.inc] });
  const scope = fork();
  await allSettled(go, { scope, params: { id: 'a' } });
  expect(scope.getState(Tasks.instances.$state).a?.n).toBe(2);
});

test.each(['direct', 'union'])(
  'a %s deletion advances a reactive selection before the next write',
  async kind => {
    const Tasks = model({ n: 0 });
    const group = union({ task: Tasks });
    const rows = Tasks.instances;
    const visible = rows.filter(createStore(true), () => true);
    const first = rows.at(visible.$ids.map(ids => ids[0] ?? null)).instance;
    const $gone = createStore<number[]>([]).on(first.deleted, (list, row) => [
      ...list,
      row.n,
    ]);
    const go = createEvent();
    sample({
      clock: go,
      target: [
        kind === 'union'
          ? group.instances.delete.prepend<void>(() => ({
              kind: 'task',
              id: 'a',
            }))
          : rows.delete.prepend<void>(() => 'a'),
        rows.delete.prepend<void>(() => 'b'),
      ],
    });
    const scope = fork({ values: [rows.seed({ a: { n: 1 }, b: { n: 2 } })] });
    expect(scope.getState(first.$id)).toBe('a');
    await allSettled(go, { scope });
    expect(scope.getState($gone)).toEqual([1, 2]);
  },
);
