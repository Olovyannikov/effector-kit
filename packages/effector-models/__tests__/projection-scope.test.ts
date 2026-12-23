import { allSettled, createStore, fork } from 'effector';
import { expect, test } from 'vitest';
import { child, model, ref, union } from '../lib';

test('a lazy projection first read in a functional instance belongs to its original model', async () => {
  const rows = model({ x: 1 }).instances;
  const readers = model(() => ({ count: rows.$count.map(n => n) })).instances;
  const a = fork(),
    b = fork();
  await allSettled(readers.create, { scope: a, params: { id: 'reader' } });
  expect(b.getState(rows.$count)).toBe(0);
  await allSettled(rows.create, { scope: b, params: { id: 'one' } });
  expect(b.getState(rows.$count)).toBe(1);
  await allSettled(readers.delete, { scope: a, params: 'reader' });
  await allSettled(rows.create, { scope: b, params: { id: 'two' } });
  expect(b.getState(rows.$count)).toBe(2);
});

test('unrelated forks cannot evict unchanged index groups', async () => {
  const Parent = model({ name: '' });
  const Rows = model({ parent: null as string | null, done: false });
  const { $idsByParent } = child({
    parent: Parent,
    children: Rows,
    field: 'parent',
  });
  const { $idsByTarget } = ref({ from: Rows, field: 'parent', to: Parent });
  const rows = Rows.instances;
  const selected = rows.filter(row => row.parent === 'p');
  async function seed(id: string) {
    const scope = fork();
    await allSettled(rows.create, {
      scope,
      params: { id, payload: { parent: 'p' } },
    });
    return {
      scope,
      children: scope.getState($idsByParent).p,
      refs: scope.getState($idsByTarget).p,
      ids: scope.getState(selected.$ids),
    };
  }
  const { scope, children, refs, ids } = await seed('original');
  for (let n = 0; n < 20; n++) await seed(String(n));
  await allSettled(rows.update, {
    scope,
    params: { id: 'original', payload: { done: true } },
  });
  expect(scope.getState(selected.$ids)).toBe(ids);
  expect(scope.getState($idsByParent).p).toBe(children);
  expect(scope.getState($idsByTarget).p).toBe(refs);
});

test('union keeps __proto__ as an own kind', async () => {
  const Tasks = model({ n: 1 });
  const group = union({ ['__proto__']: Tasks });
  const scope = fork();
  await allSettled(Tasks.instances.create, { scope, params: { id: 'j' } });
  const state = scope.getState(group.instances.$state);
  expect(Object.hasOwn(state, '__proto__')).toBe(true);
  expect(state['__proto__']).toEqual({ j: { n: 1 } });
  expect(Object.getPrototypeOf(state)).toBe(Object.prototype);
});

test('selection commands, state and reference indexes survive disposal of their first reader', async () => {
  const Parent = model({ name: '' });
  const Rows = model({ parent: null as string | null });
  const relation = ref({ from: Rows, field: 'parent', to: Parent });
  const selected = Rows.instances.filter(row => row.parent === 'p');
  const readers = model(() => {
    const deleteSelected = selected.delete.prepend<void>(() => undefined);
    return {
      deleteSelected,
      state: selected.$state.map(state => Object.keys(state)),
      refs: relation.$idsByTarget.map(index => index.p ?? []),
    };
  }).instances;
  const a = fork(),
    b = fork();
  await allSettled(readers.create, { scope: a, params: { id: 'reader' } });
  await allSettled(readers.delete, { scope: a, params: 'reader' });
  await allSettled(Rows.instances.create, {
    scope: b,
    params: { id: 'j', payload: { parent: 'p' } },
  });
  expect(b.getState(selected.$state)).toEqual({ j: { parent: 'p' } });
  expect(b.getState(relation.$idsByTarget)).toEqual({ p: ['j'] });
  await allSettled(selected.delete, { scope: b });
  expect(b.getState(selected.$state)).toEqual({});
  expect(b.getState(relation.$idsByTarget)).toEqual({});
});

test('disposing a local binding leaves the shared writer usable in every fork', async () => {
  const rows = model({ n: 0 }).instances;
  const readers = model(() => {
    const $id = createStore('a', { serialize: 'ignore' });
    return { deleted: rows.at($id).instance.deleted };
  }).instances;
  const a = fork(),
    b = fork();
  await allSettled(readers.create, { scope: a, params: { id: 'reader' } });
  expect(a.getState(readers.$ids)).toEqual(['reader']);
  await allSettled(readers.delete, { scope: a, params: 'reader' });
  for (const scope of [b, a]) {
    await allSettled(rows.create, { scope, params: { id: 'a' } });
    await allSettled(rows.clear, { scope });
    expect(scope.getState(rows.$ids)).toEqual([]);
  }
});

test('first access from a seeded fork keeps global projections in the declaring scope', async () => {
  const rows = model({ n: 0 }).instances;
  const selected = rows.filter(row => row.n > 0);
  const readers = model(() => ({
    items: rows.$items.map(items => items.length),
    count: rows.$count.map(n => n),
    keys: selected.$state.map(state => Object.keys(state)),
  })).instances;
  rows.create({ id: 'public', payload: { n: 1 } });
  const scope = fork({
    values: [rows.seed({ private: { n: 2 }, hidden: { n: 0 } })],
  });
  await allSettled(readers.create, { scope, params: { id: 'reader' } });
  expect(scope.getState(readers.$state).reader).toEqual({
    items: 2,
    count: 2,
    keys: ['private'],
  });
  expect(rows.$items.getState()).toEqual([{ n: 1 }]);
  expect(rows.$count.getState()).toBe(1);
  expect(selected.$state.getState()).toEqual({ public: { n: 1 } });
});
