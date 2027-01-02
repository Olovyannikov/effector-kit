import { allSettled, createEvent, createStore, fork, sample } from 'effector';
import { expect, test } from 'vitest';
import { model, child } from '../../lib';

const Base = model({ id: '', rank: 0, done: false });
const Tasks = Base.api({ toggle: row => ({ ...row, done: !row.done }) });
const i = Tasks.instances;
const change = createEvent<boolean>();
const $done = createStore(false).on(change, (_, value) => value);
const $order = createStore(-1);
const visible = i
  .filter($done, (row, done) => row.done === done)
  .sortBy({ order: $order }, (a, b, { order }) => order * (a.rank - b.rank));
const rows = [
  { id: 'z', payload: { id: 'local', rank: 1 } },
  { id: 'b', payload: { rank: 2 } },
  { id: 'a', payload: { rank: 2 } },
  { id: 'x', payload: { done: true } },
];

test('selection stores agree on order, preserve equal keys and follow the current fork', async () => {
  const { $state, $ids, $items, $count } = visible;
  const a = fork(),
    b = fork({ values: [[$order, 1]] });
  for (const scope of [a, b])
    await allSettled(i.create, { scope, params: rows });
  expect(a.getState($ids)).toEqual(['b', 'a', 'z']);
  expect(b.getState($ids)).toEqual(['z', 'b', 'a']);
  expect(a.getState($count)).toBe(3);
  expect(a.getState($state)).toEqual(
    Object.fromEntries(
      a.getState($ids).map(id => [id, a.getState(i.$state)[id]]),
    ),
  );
  expect(a.getState($items).map(row => row.id)).toEqual(['', '', 'local']);
  const previous = a.getState($state);
  await allSettled(i.update, {
    scope: a,
    params: { id: 'x', payload: { rank: 10 } },
  });
  expect(a.getState($state)).toBe(previous);
  await allSettled(change, { scope: a, params: true });
  expect(a.getState($ids)).toEqual(['x']);
  expect(b.getState($ids)).toEqual(['z', 'b', 'a']);
  expect(a.getState(Base.instances.$ids)).toEqual(['z', 'b', 'a', 'x']);
});

test('two writes to a reactive selection in one tick both run against current rows', async () => {
  const twice = createEvent();
  const bump = visible.update.prepend<void>(() => row => ({
    ...row,
    rank: row.rank + 1,
  }));
  sample({ clock: twice, target: [bump, bump] });
  const scope = fork();
  await allSettled(i.create, { scope, params: rows });
  await allSettled(twice, { scope });
  expect(scope.getState(i.$items).map(row => row.rank)).toEqual([3, 4, 4, 0]);
  await allSettled(visible.delete, { scope });
  expect(scope.getState(i.$ids)).toEqual(['x']);
});

test('chained writes re-evaluate membership on delivery', async () => {
  const sorted = Base.instances.sortBy((a, b) => a.rank - b.rank);
  const pending = sorted.filter(row => !row.done);
  const clear = sorted.filter(row => row.done);
  const run = createEvent<{ done: boolean }>();
  sample({ clock: run, target: [pending.update, clear.delete] });
  const scope = fork();
  await allSettled(i.create, { scope, params: rows });
  await allSettled(run, { scope, params: { done: true } });
  expect(scope.getState(i.$ids)).toEqual([]);
});

test('a child relation follows an extended model and shares unaffected id lists', async () => {
  const Children = model({ taskId: '', value: 0 });
  const c = Children.instances;
  const { $idsByParent } = child({
    parent: Tasks,
    children: Children,
    field: 'taskId',
  });
  const scope = fork();
  await allSettled(i.create, { scope, params: rows });
  await allSettled(c.create, {
    scope,
    params: [
      { id: 'one', payload: { taskId: 'a' } },
      { id: 'two', payload: { taskId: 'b' } },
    ],
  });
  const before = scope.getState($idsByParent).a;
  await allSettled(c.update, {
    scope,
    params: { id: 'one', payload: { value: 1 } },
  });
  expect(scope.getState($idsByParent).a).toBe(before);
  await allSettled(c.create, {
    scope,
    params: { id: 'three', payload: { taskId: 'b' } },
  });
  expect(scope.getState($idsByParent).a).toBe(before);
  await allSettled(Base.instances.rename, {
    scope,
    params: { from: 'a', to: 'new' },
  });
  expect(scope.getState(c.$state).one?.taskId).toBe('new');
  await allSettled(Tasks.toggle, { scope, params: { id: 'b' } });
  await allSettled(i.filter(row => row.done).delete, { scope });
  expect(scope.getState($idsByParent)).toEqual({ new: ['one'] });
  expect(scope.getState(c.$ids)).toEqual(['one']);
});

test('reactive writes see a changed filter and re-evaluate membership on every call', async () => {
  const selectDone = createEvent();
  sample({ clock: selectDone, fn: () => true, target: change });
  const changed = i.filter($done, (row, done) => row.done === done);
  sample({ clock: selectDone, target: changed.delete });
  const scope = fork();
  await allSettled(i.create, { scope, params: rows });
  await allSettled(selectDone, { scope });
  expect(scope.getState(i.$ids)).toEqual(['z', 'b', 'a']);
});

test('reactive and plain selection writes respect their target order', async () => {
  const pending = i.filter($done, (row, done) => row.done === done);
  const completed = i.filter(row => row.done);
  const run = createEvent<{ done: boolean }>();
  sample({ clock: run, target: [pending.update, completed.delete] });
  const scope = fork();
  await allSettled(i.create, { scope, params: rows });
  await allSettled(run, { scope, params: { done: true } });
  expect(scope.getState(i.$ids)).toEqual([]);
});

test('a selection write precedes a later instance command on the same clock', async () => {
  const done = i.filter(row => row.done);
  const run = createEvent<{ id: string }>();
  sample({ clock: run, target: [done.delete, Tasks.toggle] });
  const scope = fork();
  await allSettled(i.create, { scope, params: rows });
  await allSettled(run, { scope, params: { id: 'x' } });
  expect(scope.getState(i.$ids)).toEqual(['z', 'b', 'a']);
});
