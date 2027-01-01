import {
  allSettled,
  createEffect,
  createStore,
  fork,
  sample,
  scopeBind,
} from 'effector';
import { expect, test } from 'vitest';
import { child, model, ref, union, type Context } from '../../lib';

function createRows() {
  return model(({ created }: Context<{ title: string }>) => ({
    title: createStore('').on(created, (_, value) => value.title),
  }));
}

test.each(['object', 'functional', 'nested'])(
  'a scoped binding uses the global row as its default (%s)',
  async kind => {
    const $id = createStore('x');
    const scope = fork();
    function rows() {
      if (kind === 'object') return model({ title: '' }).instances;
      if (kind === 'functional') return createRows().instances;
      const parents = model(() => ({ Rows: createRows() })).instances;
      parents.create({ id: 'p' });
      scopeBind(parents.create, { scope })({ id: 'p' });
      return parents.at('p').instance.models.Rows.instances;
    }
    const instances = rows();
    instances.create({ id: 'x', payload: { title: 'public' } });
    await allSettled(instances.create, {
      scope,
      params: { id: 'x', payload: { title: 'private' } },
    });
    const $row = scopeBind(() => instances.at($id).instance.$state, {
      scope,
    })();
    expect(scope.getState($row)).toEqual({ title: 'private' });
    expect($row.getState()).toEqual({ title: 'public' });
    expect(fork().getState($row)).toBeNull();
  },
);

test('a nested binding created in a description keeps the caller’s row in its fork', async () => {
  const parents = model(() => ({ Rows: createRows() })).instances;
  const scope = fork();
  await allSettled(parents.create, { scope, params: { id: 'p' } });
  await allSettled(parents.at('p').instance.models.Rows.instances.create, {
    scope,
    params: { id: 'x', payload: { title: 'private' } },
  });
  const bind = () =>
    parents.at('p').instance.models.Rows.instances.at('x').instance.$state;
  let $row: ReturnType<typeof bind> | undefined;
  const readers = model(() => {
    $row = bind();
    return { title: $row.map(row => row?.title ?? '') };
  }).instances;
  await allSettled(readers.create, { scope, params: { id: 'r' } });
  expect(scope.getState(readers.$state)).toEqual({ r: { title: 'private' } });
  expect($row!.getState()).toBeNull();
});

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
  const Rows = model({
    reference: null as string | null,
    parent: null as string | null,
    done: false,
  });
  const { $idsByParent } = child({
    parent: Parent,
    children: Rows,
    field: 'parent',
  });
  const { $idsByTarget } = ref({ from: Rows, field: 'reference', to: Parent });
  const rows = Rows.instances;
  const selected = rows.filter(row => row.parent === 'p');
  async function seed(id: string) {
    const scope = fork();
    await allSettled(rows.create, {
      scope,
      params: { id, payload: { parent: 'p', reference: 'p' } },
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

test('a functional list first read in a fork keeps the global values of its model', async () => {
  const rows = model(({ id }) => ({ key: createStore(id) })).instances;
  const readFx = createEffect(() => [rows.$items, rows.$count]);
  rows.create({ id: 'public' });
  const scope = fork();
  await allSettled(rows.create, {
    scope,
    params: [{ id: 'secret' }, { id: 'other' }],
  });
  await allSettled(readFx, { scope });
  expect(scope.getState(rows.$items)).toEqual([
    { key: 'secret' },
    { key: 'other' },
  ]);
  expect(scope.getState(rows.$count)).toBe(2);
  expect(rows.$items.getState()).toEqual([{ key: 'public' }]);
  expect(rows.$count.getState()).toBe(1);
});

test('first access to a nested model in a fork leaves its global projection empty', async () => {
  const Parents = model(({ created }) => {
    const Children = model(({ id }) => ({ key: createStore(id) }));
    sample({
      clock: created,
      fn: () => ({ id: 'secret' }),
      target: Children.instances.create,
    });
    return { Children };
  });
  const parent = Parents.instances.at('p');
  const scope = fork();
  await allSettled(Parents.instances.create, { scope, params: { id: 'p' } });
  const readFx = createEffect(() => {
    const children = parent.instance.models.Children.instances;
    return [children.$items, children.$count];
  });
  await allSettled(readFx, { scope });
  const children = parent.instance.models.Children.instances;

  expect(scope.getState(children.$items)).toEqual([{ key: 'secret' }]);
  expect(children.$items.getState()).toEqual([]);
  expect(children.$count.getState()).toBe(0);
});

test('a late child binding keeps deeper projections out of global defaults', async () => {
  const createChild = () =>
    model(() => ({
      Tasks: model(({ created }: Context<string>) => ({
        title: createStore('').on(created, (_, value) => value),
      })),
    }));
  let child: ReturnType<typeof createChild> | undefined;
  const Parents = model(() => {
    const Child = createChild();
    child = Child;
    return { Child };
  });
  const scope = fork();
  const $id = createStore('c');
  const tasks = Parents.instances
    .at('p')
    .instance.models.Child.instances.at('c').instance.models.Tasks.instances;
  await allSettled(Parents.instances.create, { scope, params: { id: 'p' } });
  await allSettled(child!.instances.create, { scope, params: { id: 'c' } });
  await allSettled(tasks.create, {
    scope,
    params: { id: 't', payload: 'private' },
  });

  const late = child!.instances.at($id).instance.models.Tasks.instances;
  const $row = late.at('t').instance.$state;
  expect(scope.getState($row)).toEqual({ title: 'private' });
  expect(scope.getState(late.$items)).toEqual([{ title: 'private' }]);
  expect($row.getState()).toBeNull();
  expect(late.$state.getState()).toEqual({});
  expect(late.$items.getState()).toEqual([]);
  expect(fork().getState($row)).toBeNull();
});

test.each(['store', 'shape'])(
  'global deletion after creating a selection in a fork (%s)',
  async mode => {
    const rows = model({ n: 0 }).instances;
    const $id = createStore('a');
    const scope = fork({
      values: [[$id, 'b'], rows.seed({ a: { n: 0 }, b: { n: 0 } })],
    });
    rows.create([{ id: 'a' }, { id: 'b' }]);

    const selected = scopeBind(
      () =>
        mode === 'store'
          ? rows.filter($id, (_, selected, id) => id === selected)
          : rows.filter(
              { selected: $id },
              (_, { selected }, id) => id === selected,
            ),
      { scope },
    )();
    expect($id.getState()).toBe('a');
    expect(scope.getState(selected.$ids)).toEqual(['b']);
    await allSettled(selected.delete, { scope });
    expect(scope.getState(rows.$ids)).toEqual(['a']);
    selected.delete();
    expect(rows.$ids.getState()).toEqual(['b']);
  },
);

test('a selection sorted in a fork uses the global order outside it', () => {
  const rows = model({ n: 0 }).instances;
  const $direction = createStore(1);
  const scope = fork({
    values: [[$direction, -1], rows.seed({ a: { n: 1 }, b: { n: 2 } })],
  });
  rows.create([
    { id: 'a', payload: { n: 1 } },
    { id: 'b', payload: { n: 2 } },
  ]);
  const sorted = scopeBind(
    () =>
      rows.sortBy(
        { direction: $direction },
        (a, b, { direction }) => direction * (a.n - b.n),
      ),
    { scope },
  )();
  expect(scope.getState(sorted.$ids)).toEqual(['b', 'a']);
  expect(sorted.$ids.getState()).toEqual(['a', 'b']);
});

test.each(['early', 'late'])(
  'global instance observes only global creation and deletion (%s)',
  async mode => {
    const tasks = model({ n: 1 }).instances;
    let binding!: ReturnType<typeof tasks.at>;
    const readers = model(() => {
      binding = tasks.at('a');
      if (mode === 'early') {
        void binding.instance.created;
        void binding.instance.deleted;
      }
      return {};
    }).instances;
    readers.create({ id: 'reader' });
    const $seen = createStore(0).on(
      [binding.instance.created, binding.instance.deleted],
      n => n + 1,
    );
    const scope = fork();
    await allSettled(tasks.create, { scope, params: { id: 'a' } });
    await allSettled(tasks.delete, { scope, params: 'a' });
    expect(scope.getState($seen)).toBe(0);
    tasks.create({ id: 'a' });
    tasks.delete('a');
    expect($seen.getState()).toBe(2);
    readers.delete('reader');
    tasks.create({ id: 'a' });
    tasks.delete('a');
    expect($seen.getState()).toBe(2);
  },
);
