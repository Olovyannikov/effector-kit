import {
  allSettled,
  attach,
  createEvent,
  createStore,
  fork,
  sample,
  scopeBind,
  type Store,
} from 'effector';
import { expect, test } from 'vitest';
import { model, child, union, type Context } from '../lib';
import { collect } from './collect';

test.each(['union', 'child'])(
  '%s created inside a fork keeps global defaults',
  async mode => {
    const M = model({ v: 0 }),
      N = model({ parent: '' });
    M.instances.create({ id: 'public' });
    N.instances.create({ id: 'visible', payload: { parent: 'public' } });
    const scope = fork({
      values: [
        M.instances.seed({ secret: { v: 1 } }),
        N.instances.seed({ private: { parent: 'secret' } }),
      ],
    });
    const get = () =>
      mode === 'union'
        ? union({ M }).instances.$state
        : child({ parent: M, children: N, field: 'parent' }).$idsByParent;
    const $store: Store<unknown> = scopeBind(get, { scope })();
    expect(scope.getState($store)).toEqual(
      mode === 'union' ? { M: { secret: { v: 1 } } } : { secret: ['private'] },
    );
    expect(fork().getState($store)).toEqual(mode === 'union' ? { M: {} } : {});
    expect($store.getState()).toEqual(
      mode === 'union' ? { M: { public: { v: 0 } } } : { public: ['visible'] },
    );
  },
);

test.each(['create', 'restore', 'addFx'])(
  'a pending cascade blocks private %s even before the individual abort',
  async mode => {
    const cancel = createEvent<Event>();
    const P = model(({ id, created, $signal }) => {
      const rows = model({ n: 1 }).instances;
      if (id === 'a') {
        const listen = attach({
          source: $signal,
          effect: signal => {
            signal.addEventListener('abort', scopeBind(cancel), { once: true });
          },
        });
        sample({ clock: created, target: listen });
      }
      if (mode === 'restore')
        sample({
          clock: cancel,
          fn: () => ({ ids: ['x'], instances: { x: { n: 2 } }, lastId: 0 }),
          target: rows.restore,
        });
      if (mode === 'create')
        sample({ clock: cancel, fn: () => ({ id: 'x' }), target: rows.create });
      if (mode === 'addFx')
        sample({ clock: cancel, fn: () => ({}), target: rows.addFx });
      return { count: rows.$count };
    }).instances;
    const $counts = createStore({}).on(P.deleted, (s, { id, state }) => ({
      ...s,
      [id]: state.count,
    }));
    const scope = fork();
    await allSettled(P.create, {
      scope,
      params: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
    });
    await allSettled(P.delete, { scope, params: ['a', 'b'] });
    expect(scope.getState($counts)).toEqual({ a: 0, b: 0 });
    expect(scope.getState(P.$state).c!.count).toBe(1);
  },
);

test('cross-fork projected child addFx notifies its own interface', async () => {
  const projects = model(() => ({ Tasks: model(() => ({})) })).instances;
  const a = fork(),
    b = fork();
  for (const scope of [a, b])
    await allSettled(projects.create, { scope, params: { id: 'p' } });
  const bind = () => projects.at('p').Tasks.instances;
  let tasks!: ReturnType<typeof bind>;
  const reader = model(() => {
    tasks = bind();
    return {};
  }).instances;
  await allSettled(reader.create, { scope: a, params: { id: 'r' } });
  const $created = createStore<string[]>([]).on(tasks.created, (s, row) => [
    ...s,
    row.id,
  ]);
  expect(b.getState(tasks.$ids)).toEqual([]);
  const result = await allSettled(tasks.addFx, { scope: b, params: {} });
  const fresh = projects.at('p').Tasks.instances;
  expect(b.getState(fresh.$ids)).toEqual(['model-1']);
  expect(result.status).toBe('done');
  expect.soft(b.getState(tasks.$ids)).toEqual(result.value);
  expect(b.getState($created)).toEqual(result.value);
});

test.each(['read', 'addFx', 'create'])(
  'releasing a binding clears foreign references after %s',
  async mode => {
    const projects = model(() => ({
      Tasks: model(({ created }: Context<{ label: string }>) => ({
        value: createStore<{ label: string } | null>(null).on(
          created,
          (_, v) => v,
        ),
      })),
    })).instances;
    const a = fork(),
      b = fork();
    for (const scope of [a, b])
      await allSettled(projects.create, { scope, params: { id: 'p' } });
    const shared = projects.at('p').Tasks.instances;
    const bind = () => projects.at('p').Tasks;
    let tasks: ReturnType<typeof bind> | undefined;
    const reader = model(() => {
      tasks = bind();
      return {};
    }).instances;
    async function cycle() {
      await allSettled(reader.create, { scope: a, params: { id: 'r' } });
      const data = { label: 'big payload' };
      if (mode === 'read') {
        await allSettled(shared.create, {
          scope: b,
          params: { id: 'j', payload: data },
        });
        const state = b.getState(tasks!.instances.$state);
        expect(state.j!.value === data).toBe(true);
      } else if (mode === 'addFx')
        await allSettled(tasks!.instances.addFx, {
          scope: b,
          params: { payload: data },
        });
      else if (mode === 'create')
        await allSettled(tasks!.instances.create, {
          scope: b,
          params: { id: 'j', payload: data },
        });

      await allSettled(reader.delete, { scope: a, params: 'r' });
      tasks = undefined;
      await allSettled(shared.delete, {
        scope: b,
        params: b.getState(shared.$ids),
      });
      expect(b.getState(shared.$ids)).toHaveLength(0);
      return new WeakRef(data);
    }
    await cycle();
    const { reg } = b as typeof b & { reg: Record<string, unknown> };
    const before = Object.keys(reg).length;
    const refs = [];
    for (let i = 0; i < 5; i++) refs.push(await cycle());
    await collect();
    expect(refs.filter(x => x.deref())).toHaveLength(0);
    expect(Object.keys(reg)).toHaveLength(before);
    await allSettled(b);
  },
);

test('reading a shared binding in another fork only activates its projections', async () => {
  const rows = model({ n: 1 }).instances;
  const seen = createEvent<number>();
  const $log = createStore<number[]>([]).on(seen, (log, n) => [...log, n]);
  const bind = () => rows.at('x').instance;
  const select = () =>
    rows.filter(row => row.n > 0).sortBy((a, b) => a.n - b.n);
  let row!: ReturnType<typeof bind>;
  let selected!: ReturnType<typeof select>;
  const readers = model(() => {
    row = bind();
    selected = select();
    sample({ clock: row.created, fn: () => 1, target: seen });
    sample({ clock: row.$state, fn: () => 2, target: seen });
    return {};
  }).instances;
  const owner = fork(),
    other = fork();
  await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
  const $count = createStore(0).on(row.created, n => n + 1);
  const untouched = fork();
  await allSettled(rows.create, { scope: untouched, params: { id: 'x' } });
  expect(untouched.getState($count)).toBe(0);
  expect(other.getState(row.$state)).toBeNull();
  expect(other.getState(selected.$ids)).toEqual([]);
  await allSettled(rows.create, { scope: other, params: { id: 'x' } });
  expect(other.getState(row.$state)).toEqual({ n: 1 });
  expect(other.getState(selected.$ids)).toEqual(['x']);
  expect(other.getState($count)).toBe(1);
  expect(other.getState($log)).toEqual([]);
  await allSettled(rows.create, { scope: owner, params: { id: 'x' } });
  expect([...owner.getState($log)].sort()).toEqual([1, 2]);
});

test('foreign reads keep neither a discarded fork nor the binding owner alive', async () => {
  const rows = model({ n: 1 }).instances;
  const bind = () => rows.at('x').instance;
  let binding: ReturnType<typeof bind> | undefined;
  const readers = model(() => {
    binding = bind();
    return {};
  }).instances;
  async function use() {
    const owner = fork();
    await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
    async function read() {
      const b = fork();
      await allSettled(rows.create, { scope: b, params: { id: 'x' } });
      expect(b.getState(binding!.$state)).toEqual({ n: 1 });
      return new WeakRef(b);
    }
    const other = await read();
    await collect();
    expect(other.deref()).toBeUndefined();
    const live = fork();
    await allSettled(rows.create, { scope: live, params: { id: 'x' } });
    expect(live.getState(binding!.$state)).toEqual({ n: 1 });
    binding = undefined;
    return { owner: new WeakRef(owner), live };
  }
  const { owner, live } = await use();
  await collect();
  expect(owner.deref()).toBeUndefined();
  await allSettled(rows.delete, { scope: live, params: 'x' });
  expect(live.getState(rows.$ids)).toEqual([]);
});

test('one projection can notify two readers without activating sibling bindings', async () => {
  const items = model(() => ({ name: createStore('one') })).instances;
  const pick = () => items.at('x').instance;
  const log = createEvent<string>();
  const $log = createStore<string[]>([]).on(log, (s, id) => [...s, id]);
  const rows: ReturnType<typeof pick>[] = [];
  const readers = model(({ id }) => {
    const row = pick();
    rows.push(row);
    sample({ clock: row.created, fn: () => id, target: log });
    return {};
  }).instances;
  const owner = fork(),
    b = fork(),
    c = fork();
  await allSettled(readers.create, {
    scope: owner,
    params: [{ id: 'a' }, { id: 'b' }],
  });
  const $seen = createStore<number[]>([])
    .on(rows[0]!.created, s => [...s, 0])
    .on(rows[1]!.created, s => [...s, 1]);
  for (const scope of [b, c]) {
    expect(scope.getState(rows[0]!.$state)).toBeNull();
    await allSettled(items.create, { scope, params: { id: 'x' } });
    expect(scope.getState(rows[0]!.$state)).toEqual({ name: 'one' });
    expect(scope.getState($seen)).toEqual([0]);
    expect(scope.getState($log)).toEqual([]);
  }
  await allSettled(readers.delete, { scope: owner, params: 'a' });
  await allSettled(items.create, { scope: owner, params: { id: 'x' } });
  expect(owner.getState($log)).toEqual(['b']);
  for (const scope of [b, c]) {
    await allSettled(items.delete, { scope, params: 'x' });
    await allSettled(items.create, { scope, params: { id: 'x' } });
    expect(scope.getState($seen)).toEqual([0]);
  }
});

test('a command can be the first use of a child projection in another fork', async () => {
  const parents = model(() => ({ Jobs: model(() => ({})) })).instances;
  const bind = () => parents.at('p').Jobs.instances;
  let jobs!: ReturnType<typeof bind>;
  const reader = model(() => {
    jobs = bind();
    return {};
  }).instances;
  const a = fork(),
    b = fork();
  await allSettled(parents.create, { scope: b, params: { id: 'p' } });
  await allSettled(reader.create, { scope: a, params: { id: 'r' } });
  const $seen = createStore<string[]>([]).on(jobs.created, (s, { id }) => [
    ...s,
    id,
  ]);
  await allSettled(jobs.create, { scope: b, params: { id: 'x' } });
  expect(b.getState($seen)).toEqual(['x']);
  expect(b.getState(jobs.$ids)).toEqual(['x']);
});

test.each(['restore', 'create'])(
  'an object projection releases data in a foreign fork initialized by %s',
  async mode => {
    const rows = model({ n: 1 }).instances;
    const owner = fork(),
      foreign = fork();
    const bind = () => rows.at('x').instance;
    let row!: ReturnType<typeof bind>;
    const readers = model(() => {
      row = bind();
      return {};
    }).instances;
    async function cycle() {
      const data = { n: 123 };
      if (mode === 'restore')
        await allSettled(rows.restore, {
          scope: foreign,
          params: { ids: ['x'], instances: { x: data }, lastId: 0 },
        });
      else
        await allSettled(rows.create, {
          scope: foreign,
          params: { id: 'x', payload: data },
        });
      await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
      const reg = (foreign as typeof foreign & { reg: Record<string, unknown> })
        .reg;
      const before = new Set(Object.keys(reg));
      const ref = new WeakRef(foreign.getState(row.$state)!);
      const extra = Object.keys(reg).filter(id => !before.has(id));
      await allSettled(readers.delete, { scope: owner, params: 'r' });
      expect(extra.filter(id => id in reg)).toEqual([]);
      await allSettled(rows.delete, { scope: foreign, params: 'x' });
      return ref;
    }
    const refs = [await cycle(), await cycle()];
    await collect();
    expect(refs.filter(r => r.deref())).toHaveLength(0);
    await allSettled(foreign);
  },
);

test('silent restore releases the previous object snapshot', async () => {
  const rows = model({ n: 1 }).instances;
  const scope = fork();
  async function replace() {
    await allSettled(rows.create, { scope, params: { id: 'x' } });
    const old = new WeakRef(scope.getState(rows.$state).x!);
    await allSettled(rows.restore, {
      scope,
      params: { ids: [], instances: {}, lastId: 0 },
    });
    return old;
  }
  const previous = await replace();
  await collect();
  expect(previous.deref()).toBeUndefined();
  expect(scope.getState(rows.$ids)).toEqual([]);
});

test('a read-only seeded fork drops a released binding on its first write', async () => {
  const rows = model({ n: 1 }).instances;
  const owner = fork();
  const bind = () => rows.at('x').instance;
  let row!: ReturnType<typeof bind>;
  const readers = model(() => {
    row = bind();
    return {};
  }).instances;
  const data = { n: 123 };
  const foreign = fork({ values: [rows.seed({ x: data })] });
  await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
  // Effector retains the original seed in values.idMap for the lifetime of
  // the fork. Only the binding's cached value in reg belongs to the reader.
  const { reg } = foreign as typeof foreign & {
    reg: Record<string, { current: unknown }>;
  };
  const cached = () => Object.values(reg).some(ref => ref.current === data);
  expect(foreign.getState(row.$state)).toBe(data);
  expect(cached()).toBe(true);
  await allSettled(readers.delete, { scope: owner, params: 'r' });
  await allSettled(rows.delete, { scope: foreign, params: 'x' });
  expect(cached()).toBe(false);
  expect(foreign.getState(rows.$ids)).toEqual([]);
});
