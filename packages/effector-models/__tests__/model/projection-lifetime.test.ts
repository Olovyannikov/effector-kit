import {
  allSettled,
  attach,
  combine,
  createEffect,
  createEvent,
  createStore,
  fork,
  sample,
  scopeBind,
  type Store,
  type Scope,
} from 'effector';
import { expect, test, vi } from 'vitest';
import {
  model,
  spawn,
  child,
  union,
  computed,
  ref,
  normalize,
  type Context,
} from '../../lib';
import { collect } from '../collect';
import { extensionFixture } from '../extension-fixture';

function registry(scope: Scope) {
  return (scope as Scope & { reg: Record<string, { current: unknown }> }).reg;
}

async function expectCollected(
  cycle: () => Promise<WeakRef<object>>,
  count = 2,
) {
  const refs = [];
  for (let i = 0; i < count; i++) refs.push(await cycle());
  await collect();
  expect(refs.filter(ref => ref.deref())).toHaveLength(0);
}

function readerFor<T>(bind: () => T) {
  const binding: { current?: T } = {};
  const readers = model(() => {
    binding.current = bind();
    return {};
  }).instances;
  return { readers, binding };
}

async function expectReaderCollected(
  readers: ReturnType<typeof readerFor>['readers'],
  beforeCollect?: () => void | Promise<void>,
) {
  await expectCollected(async () => {
    const owner = fork();
    await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
    await beforeCollect?.();
    return new WeakRef(owner);
  }, 1);
}

function rowFixture(mode: 'object' | 'functional') {
  const rows =
    mode === 'object'
      ? model({ n: 1 }).instances
      : model(() => ({ n: createStore(1) })).instances;
  function create(scope: Scope, id: string) {
    return allSettled<Parameters<typeof rows.create>[0]>(rows.create, {
      scope,
      params: { id },
    });
  }
  return { rows, create };
}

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
        const listenForAbortFx = attach({
          source: $signal,
          effect: signal => {
            signal.addEventListener('abort', scopeBind(cancel), { once: true });
          },
        });
        sample({ clock: created, target: listenForAbortFx });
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

test('cross-fork projected child addFx rejects without lifecycle events', async () => {
  const projects = model(() => ({ Tasks: model(() => ({})) })).instances;
  const a = fork(),
    b = fork();
  for (const scope of [a, b])
    await allSettled(projects.create, { scope, params: { id: 'p' } });
  const bind = () => projects.at('p').instance.models.Tasks.instances;
  const { readers, binding } = readerFor(bind);
  await allSettled(readers.create, { scope: a, params: { id: 'r' } });
  const tasks = binding.current!;
  const $created = createStore<string[]>([]).on(tasks.created, (s, row) => [
    ...s,
    row.id,
  ]);
  expect(b.getState(tasks.$ids)).toEqual([]);
  const result = await allSettled(tasks.addFx, { scope: b, params: {} });
  const fresh = projects.at('p').instance.models.Tasks.instances;
  expect(b.getState(fresh.$ids)).toEqual([]);
  expect(result).toMatchObject({
    status: 'fail',
    value: { name: 'AbortError' },
  });
  expect.soft(b.getState(tasks.$ids)).toEqual([]);
  expect(b.getState($created)).toEqual([]);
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
    const shared = projects.at('p').instance.models.Tasks.instances;
    const bind = () => projects.at('p').instance.models.Tasks;
    const { readers, binding } = readerFor(bind);
    async function cycle() {
      await allSettled(readers.create, { scope: a, params: { id: 'r' } });
      const data = { label: 'big payload' };
      if (mode === 'read') {
        await allSettled(shared.create, {
          scope: b,
          params: { id: 'j', payload: data },
        });
        const state = b.getState(binding.current!.instances.$state);
        expect(state).toEqual({});
      } else if (mode === 'addFx')
        await allSettled(binding.current!.instances.addFx, {
          scope: b,
          params: { payload: data },
        });
      else if (mode === 'create')
        await allSettled(binding.current!.instances.create, {
          scope: b,
          params: { id: 'j', payload: data },
        });

      await allSettled(readers.delete, { scope: a, params: 'r' });
      delete binding.current;
      await allSettled(shared.delete, {
        scope: b,
        params: b.getState(shared.$ids),
      });
      expect(b.getState(shared.$ids)).toHaveLength(0);
      return new WeakRef(data);
    }
    await cycle();
    const reg = registry(b);
    const before = Object.keys(reg).length;
    await expectCollected(cycle, 5);
    expect(Object.keys(reg)).toHaveLength(before);
    await allSettled(b);
  },
);

test('reading a shared binding in another fork leaves projections empty', async () => {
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
  expect(other.getState(row.$state)).toBeNull();
  expect(other.getState(selected.$ids)).toEqual([]);
  expect(other.getState($count)).toBe(0);
  expect(other.getState($log)).toEqual([]);
  await allSettled(rows.create, { scope: owner, params: { id: 'x' } });
  expect([...owner.getState($log)].sort()).toEqual([1, 2]);
});

test('foreign reads keep neither a discarded fork nor the binding owner alive', async () => {
  const rows = model({ n: 1 }).instances;
  const { readers, binding } = readerFor(() => rows.at('x').instance);
  async function use() {
    const owner = fork();
    await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
    async function read() {
      const b = fork();
      await allSettled(rows.create, { scope: b, params: { id: 'x' } });
      expect(b.getState(binding.current!.$state)).toBeNull();
      return new WeakRef(b);
    }
    const other = await read();
    await collect();
    expect(other.deref()).toBeUndefined();
    const live = fork();
    await allSettled(rows.create, { scope: live, params: { id: 'x' } });
    expect(live.getState(binding.current!.$state)).toBeNull();
    delete binding.current;
    return { owner: new WeakRef(owner), live };
  }
  const { owner, live } = await use();
  await collect();
  expect(owner.deref()).toBeUndefined();
  await allSettled(rows.delete, { scope: live, params: 'x' });
  expect(live.getState(rows.$ids)).toEqual([]);
});

test('two foreign readers cannot activate a projection', async () => {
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
    expect(scope.getState(rows[0]!.$state)).toBeNull();
    expect(scope.getState($seen)).toEqual([]);
    expect(scope.getState($log)).toEqual([]);
  }
  await allSettled(readers.delete, { scope: owner, params: 'a' });
  await allSettled(items.create, { scope: owner, params: { id: 'x' } });
  expect(owner.getState($log)).toEqual(['b']);
  for (const scope of [b, c]) {
    await allSettled(items.delete, { scope, params: 'x' });
    await allSettled(items.create, { scope, params: { id: 'x' } });
    expect(scope.getState($seen)).toEqual([]);
  }
});

test('foreign child commands cannot activate projections', async () => {
  const parents = model(() => ({ Jobs: model(() => ({})) })).instances;
  const bind = () => parents.at('p').instance.models.Jobs.instances;
  const { readers, binding } = readerFor(bind);
  const a = fork(),
    b = fork();
  await allSettled(parents.create, { scope: b, params: { id: 'p' } });
  await allSettled(readers.create, { scope: a, params: { id: 'r' } });
  const jobs = binding.current!;
  const $seen = createStore<string[]>([]).on(jobs.created, (s, { id }) => [
    ...s,
    id,
  ]);
  await allSettled(jobs.create, { scope: b, params: { id: 'x' } });
  expect(b.getState($seen)).toEqual([]);
  expect(b.getState(jobs.$ids)).toEqual([]);
});

test.each(['restore', 'create'])(
  'an object projection releases data in a foreign fork initialized by %s',
  async mode => {
    const rows = model({ n: 1 }).instances;
    const owner = fork(),
      foreign = fork();
    const { readers, binding } = readerFor(() => rows.at('x').instance);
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
      expect(foreign.getState(binding.current!.$state)).toBeNull();

      const ref = new WeakRef(foreign.getState(rows.$state).x!);

      await allSettled(readers.delete, { scope: owner, params: 'r' });

      await allSettled(rows.delete, { scope: foreign, params: 'x' });
      return ref;
    }
    await expectCollected(cycle);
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

test('a read-only seeded fork never caches a foreign projection', async () => {
  const rows = model({ n: 1 }).instances;
  const owner = fork();
  const { readers, binding } = readerFor(() => rows.at('x').instance);
  const data = { n: 123 };
  const foreign = fork({ values: [rows.seed({ x: data })] });
  await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
  // Effector retains the original seed in values.idMap for the lifetime of
  // the fork. Only the binding's cached value in reg belongs to the reader.
  const reg = registry(foreign);
  const cached = () => Object.values(reg).some(ref => ref.current === data);
  expect(foreign.getState(binding.current!.$state)).toBeNull();
  expect(cached()).toBe(false);
  await allSettled(readers.delete, { scope: owner, params: 'r' });
  await allSettled(rows.delete, { scope: foreign, params: 'x' });
  expect(cached()).toBe(false);
  expect(foreign.getState(rows.$ids)).toEqual([]);
});

test('reading a selection leaves its private refinements inactive', async () => {
  const rows = model({ n: 0 }).instances;
  const select = () => rows.filter(row => row.n > 0);
  let first!: ReturnType<typeof select>;
  const predicate = vi.fn(() => true);
  const readers = model(() => {
    first = select();
    const second = first.filter(predicate);
    return { selected: second.$ids };
  }).instances;
  const owner = fork(),
    other = fork();
  await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
  expect(other.getState(first.$ids)).toEqual([]);
  await allSettled(rows.create, {
    scope: other,
    params: { id: 'x', payload: { n: 42 } },
  });
  expect(other.getState(first.$ids)).toEqual([]);
  expect(predicate).not.toHaveBeenCalled();
});

test.each(['early', 'late'])(
  'reading a child binding leaves %s siblings inactive',
  async mode => {
    const parents = model(() => ({ Jobs: model(() => ({})) })).instances;
    const bind = () => parents.at('p').instance.models.Jobs.instances;
    let jobs!: ReturnType<typeof bind>;
    const pair = () => [jobs.at('x').instance, jobs.at('y').instance] as const;
    let rows!: ReturnType<typeof pair>;
    const readers = model(() => {
      jobs = bind();
      if (mode === 'early') rows = pair();
      return {};
    }).instances;
    const owner = fork(),
      other = fork();
    await allSettled(parents.create, { scope: other, params: { id: 'p' } });
    await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
    if (mode === 'late') rows = pair();
    const [x, y] = rows;
    const $parentEvents = createStore(0).on(jobs.created, n => n + 1);
    parents.create({ id: 'p' });
    bind().create({ id: 'global' });
    expect($parentEvents.getState()).toBe(0);
    const $seen = createStore<string[]>([])
      .on(x.created, s => [...s, 'x'])
      .on(y.created, s => [...s, 'y'])
      .on(x.deleted, s => [...s, '-x'])
      .on(y.deleted, s => [...s, '-y']);
    expect(other.getState(x.$state)).toBeNull();
    const shared = bind();
    await allSettled(shared.create, {
      scope: other,
      params: [{ id: 'y' }, { id: 'x' }],
    });
    await allSettled(shared.delete, { scope: other, params: ['y', 'x'] });
    expect(other.getState($seen)).toEqual([]);
  },
);

test.each(['object', 'functional'] as const)(
  'reading a reactive %s binding id in another scope leaves both bindings inactive',
  async mode => {
    const { rows, create } = rowFixture(mode);
    const $id = createStore('x');
    const { readers, binding } = readerFor(
      () => [rows.at($id).instance, rows.at($id).instance] as const,
    );
    const owner = fork(),
      other = fork();
    await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
    const [row, sibling] = binding.current!;
    const $seen = createStore<string[]>([])
      .on([row.created], s => [...s, 'row'])
      .on([sibling.created], s => [...s, 'sibling']);
    expect(other.getState(row.$id)).toBeNull();
    await create(other, 'x');
    expect(other.getState($seen)).toEqual([]);
  },
);

test.each(['static', 'reactive'])(
  'spawn respects a %s child binding and its lifetime',
  async mode => {
    const parents = model(() => ({
      Jobs: model(() => ({ runFx: createEffect(async () => 1) })),
      Notes: model(() => ({})),
    })).instances;
    const $id = createStore('p');
    const bind = () => parents.at(mode === 'static' ? 'p' : $id);
    const { readers, binding } = readerFor(bind);
    const owner = fork();
    await allSettled(parents.create, { scope: owner, params: { id: 'p' } });
    await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
    const project = binding.current!;
    const runFx = spawn(project.instance.models.Jobs.runFx);
    const $seen = createStore<string[]>([])
      .on(project.instance.models.Jobs.instances.created, s => [
        ...s,
        'created',
      ])
      .on(project.instance.models.Jobs.instances.deleted, s => [
        ...s,
        'deleted',
      ])
      .on(project.instance.models.Notes.instances.created, s => [...s, 'note']);
    expect(await allSettled(runFx, { scope: owner })).toEqual({
      status: 'done',
      value: 1,
    });
    await allSettled(parents.at('p').instance.models.Notes.instances.create, {
      scope: owner,
      params: { id: 'n' },
    });
    expect.soft(owner.getState($seen)).toEqual(['created', 'deleted', 'note']);
    await allSettled(readers.delete, { scope: owner, params: 'r' });
    expect(await allSettled(runFx, { scope: owner })).toMatchObject({
      status: 'fail',
      value: { name: 'AbortError' },
    });
  },
);

test.each(['object', 'functional'] as const)(
  'a local %s selector deletes the current last row in the owning fork',
  async mode => {
    const { rows, create } = rowFixture(mode);
    const bind = () => {
      const $lastIndex = rows.$ids.map(ids => ids.length - 1);
      const $last = combine(
        rows.$ids,
        $lastIndex,
        (ids, index) => ids[index] ?? null,
      );
      return rows.at($last).instance;
    };
    const { readers, binding } = readerFor(bind);
    const owner = fork();
    await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
    const row = binding.current!;
    await create(owner, 'x');
    expect(owner.getState(row.$state)).toEqual({ n: 1 });
    await create(owner, 'y');
    await allSettled(row.delete, { scope: owner });
    expect(owner.getState(rows.$ids)).toEqual(['x']);
    expect(owner.getState(row.$id)).toBe('x');
  },
);

test.each(['at', 'filter'])(
  'releasing the %s binding frees its local selector in the owning fork',
  async mode => {
    const rows = model({ n: 1 }).instances;
    const owner = fork();
    await allSettled(rows.create, { scope: owner, params: { id: 'x' } });
    const { readers, binding } = readerFor(() => {
      const token = { id: 'x' };
      const $token = createStore(token, { serialize: 'ignore' });
      const $selection: Store<unknown> =
        mode === 'at'
          ? rows.at($token.map(t => t.id)).instance.$state
          : rows.filter($token, (_, t, id) => t.id === id).$ids;
      return { $selection, ref: new WeakRef(token) };
    });
    async function cycle() {
      await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
      const { $selection, ref } = binding.current!;
      expect(owner.getState($selection)).toEqual(
        mode === 'at' ? { n: 1 } : ['x'],
      );
      await allSettled(readers.delete, { scope: owner, params: 'r' });
      delete binding.current;
      return ref;
    }
    await expectCollected(cycle);
    await allSettled(owner);
  },
);

test.each(['binding', 'selection'])(
  'reading a retained %s after disposal releases its local data',
  async kind => {
    const rows = model({ n: 1 }).instances;
    const scope = fork();
    await allSettled(rows.create, { scope, params: { id: 'x' } });
    const retained: Store<unknown>[] = [];
    const refs: WeakRef<object>[] = [];
    const readers = model(() => {
      const token = { id: 'x' };
      refs.push(new WeakRef(token));
      const $token = createStore(token, { serialize: 'ignore' });
      const $view =
        kind === 'binding'
          ? rows.at($token.map(t => t.id)).instance.$state
          : rows.filter((_, id) => id === token.id).$ids;
      retained.push($view);
      return {};
    }).instances;
    const counts: number[] = [];
    for (let i = 0; i < 5; i++) {
      await allSettled(readers.create, { scope, params: { id: 's' } });
      const $view = retained[i]!;
      expect(scope.getState($view)).toEqual(
        kind === 'binding' ? { n: 1 } : ['x'],
      );
      await allSettled(readers.delete, { scope, params: 's' });
      expect(scope.getState($view)).toEqual(kind === 'binding' ? null : []);
      counts.push(Object.keys(registry(scope)).length);
    }
    await collect();
    expect(refs.filter(ref => ref.deref())).toHaveLength(0);
    expect(new Set(counts).size).toBe(1);
    expect(scope.getState(retained[0]!)).toEqual(
      kind === 'binding' ? null : [],
    );
  },
);

test.each(['binding', 'selection'])(
  'using a public address in another %s does not retain private inputs',
  async kind => {
    const rows = model({ n: 1 }).instances;
    const scope = fork();
    const retained: Store<string | null>[] = [];
    const { readers, binding } = readerFor(() => {
      const token = { id: 'x' };
      const $token = createStore(token, { serialize: 'ignore' });
      const $id = rows.at($token.map(t => t.id)).instance.$id;
      retained.push($id);
      const remove =
        kind === 'binding'
          ? rows.at($id).instance.delete
          : rows.filter($id, (_, selected, id) => id === selected).delete;
      return { ref: new WeakRef(token), remove };
    });
    await allSettled(rows.create, { scope, params: { id: 'x' } });
    await allSettled(readers.create, { scope, params: { id: 'r' } });
    await collect();
    expect(scope.getState(retained[0]!)).toBe('x');
    await allSettled(binding.current!.remove, { scope });
    expect(scope.getState(rows.$ids)).toEqual([]);
    const ref = binding.current!.ref;
    delete binding.current;
    await allSettled(readers.delete, { scope, params: 'r' });
    await collect();
    expect(ref.deref()).toBeUndefined();
    expect(scope.getState(retained[0]!)).toBeNull();
  },
);

test('reading an id subscribes to ancestors created by another instance', async () => {
  const parents = model(() => ({ Jobs: model(() => ({})) })).instances;
  const owner = fork();
  await allSettled(parents.create, { scope: owner, params: { id: 'p' } });
  const first = readerFor(() => parents.at('p').instance.models.Jobs.instances);
  await allSettled(first.readers.create, { scope: owner, params: { id: 'a' } });
  const second = readerFor(() => first.binding.current!.at('x').instance);
  await allSettled(second.readers.create, {
    scope: owner,
    params: { id: 'b' },
  });
  const row = second.binding.current!;
  const $seen = createStore(0).on(row.created, n => n + 1);
  expect(owner.getState(row.$id)).toBe('x');
  await allSettled(parents.at('p').instance.models.Jobs.instances.create, {
    scope: owner,
    params: { id: 'x' },
  });
  expect(owner.getState($seen)).toBe(1);
});

test.each(['map', 'filter'] as const)(
  'early spawn resolves the child projection for %s',
  async key => {
    const parents = model(() => ({
      Jobs: model(() => ({
        map: createEffect(async () => 1),
        filter: createEffect(async () => 1),
      })),
    })).instances;
    const { readers, binding } = readerFor(() => parents.at('p'));
    const other = fork();
    await allSettled(readers.create, { scope: other, params: { id: 'r' } });
    const jobs = binding.current!.instance.models.Jobs;
    const runFx = spawn(jobs[key]);
    const $seen = createStore<string[]>([])
      .on(jobs.instances.created, s => [...s, 'created'])
      .on(jobs.instances.deleted, s => [...s, 'deleted']);
    await allSettled(parents.create, { scope: other, params: { id: 'p' } });
    expect(await allSettled(runFx, { scope: other })).toEqual({
      status: 'done',
      value: 1,
    });
    expect(other.getState($seen)).toEqual(['created', 'deleted']);
  },
);

function deferredJobs(key: 'graphite' | 'map' | 'bind') {
  const parents = model(() => ({
    Jobs: model(() => {
      const run = createEvent();
      return {
        graphite: run,
        map: run,
        bind: run,
        count: createStore(0).on(run, n => n + 1),
      };
    }),
  })).instances;
  return {
    parents,
    ...readerFor(() => parents.at('p').instance.models.Jobs[key]),
  };
}

test.each(['graphite', 'map', 'bind'] as const)(
  'a saved %s command skips delivery on first use after disposal',
  async key => {
    const { parents, readers, binding } = deferredJobs(key);
    const scope = fork();
    await allSettled(readers.create, { scope, params: { id: 'r' } });
    const saved = binding.current!;
    await allSettled(parents.create, { scope, params: { id: 'p' } });
    const jobs = parents.at('p').instance.models.Jobs.instances;
    await allSettled(jobs.create, { scope, params: { id: 'j' } });
    await allSettled(readers.delete, { scope, params: 'r' });
    await allSettled(readers.create, { scope, params: { id: 'r' } });
    scopeBind(saved, { scope })({ id: 'j' });
    const $attempts = createStore(0).on(saved, n => n + 1);
    await allSettled(saved, { scope, params: { id: 'j' } });
    expect(scope.getState(jobs.$state).j?.count).toBe(0);
    await allSettled(binding.current!, { scope, params: { id: 'j' } });
    expect(scope.getState(jobs.$state).j?.count).toBe(1);
    expect(scope.getState($attempts)).toBe(1);
  },
);

test.each(['deleted', 'collected'])(
  'a saved command outlives its first observer after its owner is %s',
  async mode => {
    const { parents, readers, binding } = deferredJobs('graphite');
    async function open() {
      const owner = fork();
      await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
      if (mode === 'deleted')
        await allSettled(readers.delete, { scope: owner, params: 'r' });
      return new WeakRef(owner);
    }
    if (mode === 'collected') await expectCollected(open, 1);
    else await open();
    const saved = binding.current!;
    const scope = fork();
    await allSettled(parents.create, { scope, params: { id: 'p' } });
    const jobs = parents.at('p').instance.models.Jobs.instances;
    await allSettled(jobs.create, { scope, params: { id: 'j' } });
    if (mode === 'collected') scopeBind(saved, { scope })({ id: 'j' });
    const observers = model(() => ({
      attempts: createStore(0).on(saved, n => n + 1),
    })).instances;
    await allSettled(observers.create, { scope, params: { id: 'o' } });
    expect(scope.getState(observers.$ids)).toEqual(
      mode === 'deleted' ? [] : ['o'],
    );
    const $attempts = createStore(0).on(saved, n => n + 1);
    await allSettled(saved, { scope, params: { id: 'j' } });
    expect(scope.getState(observers.$state).o?.attempts).toBe(
      mode === 'deleted' ? undefined : 1,
    );
    await allSettled(observers.delete, { scope, params: 'o' });
    await allSettled(saved, { scope, params: { id: 'j' } });
    expect(scope.getState($attempts)).toBe(2);
    expect(scope.getState(jobs.$state).j?.count).toBe(0);
  },
);

test.each(['at', 'filter'])(
  'a saved %s command cannot write after its owner fork is collected',
  async kind => {
    const rows = model({ n: 1 }).instances;
    const { readers, binding } = readerFor(() =>
      kind === 'at'
        ? rows.at('x').instance.delete
        : rows.filter(() => true).delete,
    );
    const scope = fork();
    await allSettled(rows.create, { scope, params: { id: 'x' } });
    await expectReaderCollected(readers);
    await allSettled(binding.current!, { scope });
    expect(scope.getState(rows.$ids)).toEqual(['x']);
  },
);

test.each(['store', 'late selection'])(
  'an external binding skips a %s after its owner fork is collected',
  async kind => {
    const rows = model({ n: 1 }).instances;
    const { readers, binding } = readerFor(() => ({
      $id: createStore('x'),
      selected: rows.filter(() => true),
    }));
    const scope = fork();
    await allSettled(rows.create, { scope, params: { id: 'x' } });
    let remove!: () => void;
    await expectReaderCollected(readers, () => {
      const { $id, selected } = binding.current!;
      const $key =
        kind === 'store' ? $id : selected.$ids.map(ids => ids[0] ?? null);
      remove = scopeBind(rows.at($key).instance.delete, { scope });
    });
    remove();
    await allSettled(scope);
    expect(scope.getState(rows.$ids)).toEqual(['x']);
  },
);

test('a collected owner fork disables saved child allocation and spawn', async () => {
  const parents = model(() => ({
    Jobs: model(() => ({ runFx: createEffect(async () => 1) })),
  })).instances;
  const { readers, binding } = readerFor(() => {
    const jobs = parents.at('p').instance.models.Jobs;
    return { addFx: jobs.instances.addFx, runFx: spawn(jobs.runFx) };
  });
  const scope = fork();
  await allSettled(parents.create, { scope, params: { id: 'p' } });
  await expectReaderCollected(readers, async () => {
    expect(await allSettled(binding.current!.runFx, { scope })).toMatchObject({
      status: 'fail',
      value: { name: 'AbortError' },
    });
  });
  const { runFx, addFx } = binding.current!;
  const failure = { status: 'fail', value: { name: 'AbortError' } };
  expect(await allSettled(runFx, { scope })).toMatchObject(failure);
  expect(await allSettled(addFx, { scope, params: {} })).toMatchObject(failure);
  expect(
    scope.getState(parents.at('p').instance.models.Jobs.instances.$ids),
  ).toEqual([]);
});

test('a separate spawn owner must stay live even with a live child binding', async () => {
  const run = vi.fn(async () => 42);
  const parents = model(() => ({
    Jobs: model(() => ({ runFx: createEffect(run) })),
  })).instances;
  const scope = fork();
  await allSettled(parents.create, { scope, params: { id: 'p' } });
  const source = readerFor(() => parents.at('p').instance.models.Jobs);
  const owner = scope;
  await allSettled(source.readers.create, {
    scope: owner,
    params: { id: 'a' },
  });
  const jobs = source.binding.current!;
  const $created = createStore(0).on(jobs.instances.created, n => n + 1);
  const { readers, binding } = readerFor(() => spawn(jobs.runFx));
  await allSettled(readers.create, { scope, params: { id: 'r' } });
  expect(await allSettled(binding.current!, { scope })).toEqual({
    status: 'done',
    value: 42,
  });
  await allSettled(readers.delete, { scope, params: 'r' });
  expect(await allSettled(binding.current!, { scope })).toMatchObject({
    status: 'fail',
    value: { name: 'AbortError' },
  });
  expect(scope.getState($created)).toBe(1);
  expect(run).toHaveBeenCalledTimes(1);
  expect(await allSettled(spawn(jobs.runFx), { scope })).toEqual({
    status: 'done',
    value: 42,
  });
  expect(owner.getState(source.readers.$ids)).toEqual(['a']);
});

test.each(['same', 'another'])(
  'a shared child cannot start while the spawn owner is closing (%s fork)',
  async kind => {
    const run = vi.fn(async () => 42);
    const parents = model(() => ({
      Jobs: model(() => ({ runFx: createEffect(run) })),
    })).instances;
    const jobs = parents.at('p').instance.models.Jobs;
    const $created = createStore(0).on(jobs.instances.created, n => n + 1);
    const scope = fork();
    const owner = kind === 'same' ? scope : fork();
    await allSettled(parents.create, { scope, params: { id: 'p' } });
    let attempt!: Promise<unknown>;
    const readers = model(({ $signal }) => {
      const runFx = spawn(jobs.runFx);
      const start = scopeBind(runFx, { scope });
      onAbort($signal, () => {
        attempt = start().catch(error => error);
      });
      return { runFx };
    }).instances;
    await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
    await allSettled(readers.delete, { scope: owner, params: 'r' });
    expect(await attempt).toMatchObject({ name: 'AbortError' });
    await allSettled(scope);
    expect(scope.getState($created)).toBe(0);
    expect(run).not.toHaveBeenCalled();
  },
);

test('a late child binding uses the current local selector for deletion', async () => {
  const parents = model(() => ({
    Jobs: model(() => ({ n: createStore(0) })),
  })).instances;
  const owner = fork();
  await allSettled(parents.create, { scope: owner, params: { id: 'p' } });
  const { readers, binding } = readerFor(() => {
    const jobs = parents.at('p').instance.models.Jobs.instances;
    return { jobs, $last: jobs.$ids.map(ids => ids.at(-1) ?? null) };
  });
  await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
  const { jobs, $last } = binding.current!;
  const last = jobs.at($last).instance;
  const shared = parents.at('p').instance.models.Jobs.instances;
  await allSettled(shared.create, { scope: owner, params: { id: 'x' } });
  expect(owner.getState(last.$state)).toEqual({ n: 0 });
  await allSettled(shared.create, { scope: owner, params: { id: 'y' } });
  await allSettled(last.delete, { scope: owner });
  expect(owner.getState(shared.$ids)).toEqual(['x']);
});

test('a late filter follows a selector declared in the owning instance', async () => {
  const rows = model({ n: 1 }).instances;
  const owner = fork();
  const { readers, binding } = readerFor(() => ({
    root: rows.filter(() => true),
    $last: rows.$ids.map(ids => ids.at(-1) ?? null),
  }));
  await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
  const { root, $last } = binding.current!;
  const selected = root.filter($last, (_, last, id) => last === id);
  await allSettled(rows.create, { scope: owner, params: { id: 'x' } });
  expect(owner.getState(selected.$ids)).toEqual(['x']);
  await allSettled(rows.create, { scope: owner, params: { id: 'y' } });
  await allSettled(selected.delete, { scope: owner });
  expect(owner.getState(rows.$ids)).toEqual(['x']);
});

test.each(['object', 'functional'] as const)(
  'the first global %s command uses the latest id',
  async mode => {
    const { rows } = rowFixture(mode);
    const selected = createEvent<string>();
    const $id = createStore('x').on(selected, (_, id) => id);
    const { readers, binding } = readerFor(() => rows.at($id).instance);
    readers.create({ id: 'r' });
    const create: (entries: { id: string }[]) => void = rows.create;
    create([{ id: 'x' }, { id: 'y' }]);
    selected('y');
    binding.current!.delete();
    expect(rows.$ids.getState()).toEqual(['x']);
  },
);

async function lateSelector($ids: Store<readonly string[]>) {
  const { readers, binding } = readerFor(() =>
    $ids.map(ids => ids.at(-1) ?? 'x'),
  );
  readers.create({ id: 'r' });
  return binding.current!;
}

test.each(['direct', 'shape'])(
  'a global filter reads a late %s selector before its first command',
  async mode => {
    const rows = model({ n: 1 }).instances;
    const $last = await lateSelector(rows.$ids);
    rows.create([{ id: 'x' }, { id: 'y' }]);
    const selected =
      mode === 'direct'
        ? rows.filter($last, (_, last, id) => id === last)
        : rows.filter({ last: $last }, (_, source, id) => id === source.last);
    selected.delete();
    expect(rows.$ids.getState()).toEqual(['x']);
    rows.create({ id: 'z' });
    expect(selected.$ids.getState()).toEqual(['z']);
  },
);

test.each(['object', 'functional'])(
  'a global %s binding reads the same late selector for id and state',
  async mode => {
    const rows =
      mode === 'object'
        ? model({ title: '' }).instances
        : model(({ id }: Context<{ title: string }>) => ({
            title: createStore(id),
          })).instances;
    const $last = await lateSelector(rows.$ids);
    const create = (id: string) => {
      const entry = { id, payload: { title: id } };
      rows.create(entry);
    };
    create('x');
    create('y');
    const row = rows.at($last).instance;
    expect(row.$id.getState()).toBe('y');
    expect(row.$state.getState()).toEqual({ title: 'y' });
    create('z');
    expect(row.$state.getState()).toEqual({ title: 'z' });
  },
);

test('global reads of scoped bindings stay empty', async () => {
  const rows = model({ n: 1 }).instances;
  const check = vi.fn(() => true);
  const { readers, binding } = readerFor(() => {
    const all = rows.filter(() => true);
    const $privateIds = all.filter(check).$ids;
    return { row: rows.at('x').instance, all, $privateIds };
  });
  const scope = fork();
  await allSettled(readers.create, { scope, params: { id: 'r' } });
  const { row, all } = binding.current!;
  const $count = createStore(0).on(row.created, n => n + 1);
  rows.create({ id: 'a' });
  expect(row.$state.getState()).toBeNull();
  expect(all.$ids.getState()).toEqual([]);
  rows.create({ id: 'x' });
  expect(row.$state.getState()).toBeNull();
  expect(all.$ids.getState()).toEqual([]);
  expect($count.getState()).toBe(0);
  expect(check).not.toHaveBeenCalled();
});

test('global reads of a scoped selection remain empty across changes', async () => {
  const rows = model({ n: 1 }).instances;
  const selected = createEvent<string>();
  const $id = createStore('x').on(selected, (_, id) => id);
  const { readers, binding } = readerFor(() => rows.at($id).instance);
  const owner = fork();
  await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
  rows.create([
    { id: 'x', payload: { n: 11 } },
    { id: 'y', payload: { n: 22 } },
  ]);
  selected('y');
  const row = binding.current!;
  expect(row.$id.getState()).toBeNull();
  expect(row.$state.getState()).toBeNull();
  selected('x');
  expect(row.$state.getState()).toBeNull();
});

test.each(['owner', 'other'])(
  'an unbatched command reads the new id in the %s fork',
  async mode => {
    const rows = model(() => ({ n: createStore(1) })).instances;
    const selected = createEvent<string>();
    const $id = createStore('x').on(selected, (_, id) => id);
    const { readers, binding } = readerFor(() => rows.at($id).instance);
    const owner = fork();
    const scope = mode === 'owner' ? owner : fork();
    await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
    const row = binding.current!;
    sample({
      clock: $id,
      fn: () => undefined,
      target: row.delete,
      batch: false,
    });
    await allSettled(rows.create, {
      scope,
      params: [{ id: 'x' }, { id: 'y' }],
    });
    expect(scope.getState(row.$id)).toBe(mode === 'owner' ? 'x' : null);
    await allSettled(selected, { scope, params: 'y' });
    expect(scope.getState(rows.$ids)).toEqual(
      mode === 'owner' ? ['x'] : ['x', 'y'],
    );
  },
);

test('reading a local selector before creating a filter keeps it current', async () => {
  const rows = model({ n: 1 }).instances;
  const { readers, binding } = readerFor(() => ({
    all: rows.filter(() => true),
    $last: rows.$ids.map(ids => ids.at(-1) ?? null),
  }));
  const scope = fork();
  await allSettled(readers.create, { scope, params: { id: 'r' } });
  const { all, $last } = binding.current!;
  await allSettled(rows.create, { scope, params: { id: 'x' } });
  expect(scope.getState($last)).toBe('x');
  const selected = all.filter($last, (_, last, id) => last === id);
  expect(scope.getState(selected.$ids)).toEqual(['x']);
  await allSettled(rows.create, { scope, params: { id: 'y' } });
  await allSettled(selected.delete, { scope });
  expect(scope.getState(rows.$ids)).toEqual(['x']);
});

test('a selector and a binding can belong to different instances', async () => {
  const rows = model({ n: 1 }).instances;
  const first = readerFor(() => rows.$ids.map(ids => ids.at(-1) ?? null));
  const second = readerFor(() => rows.at(first.binding.current!).instance);
  const scope = fork();
  await allSettled(first.readers.create, { scope, params: { id: 'a' } });
  await allSettled(second.readers.create, {
    scope,
    params: { id: 'b' },
  });
  const row = second.binding.current!;
  await allSettled(rows.create, { scope, params: { id: 'x' } });
  expect(scope.getState(row.$id)).toBe('x');
  await allSettled(rows.create, { scope, params: { id: 'y' } });
  await allSettled(row.delete, { scope });
  expect(scope.getState(rows.$ids)).toEqual(['x']);
});

test.each(['object', 'functional'] as const)(
  '%s bindings cannot delete the default id after losing their selector',
  async mode => {
    const { rows, create } = rowFixture(mode);
    const picked = createEvent<string>();
    const $picked = createStore('x').on(picked, (_, id) => id);
    const first = readerFor(() => $picked.map(id => id));
    const second = readerFor(() => rows.at(first.binding.current!).instance);
    const owner = fork();
    const other = fork();
    await allSettled(first.readers.create, {
      scope: owner,
      params: { id: 'a' },
    });
    await allSettled(second.readers.create, {
      scope: owner,
      params: { id: 'b' },
    });
    const row = second.binding.current!;
    for (const scope of [owner, other]) {
      await create(scope, 'x');
      await create(scope, 'y');
      await allSettled(picked, { scope, params: 'y' });
      expect(scope.getState(row.$id)).toBe(scope === owner ? 'y' : null);
    }
    await allSettled(first.readers.delete, { scope: owner, params: 'a' });
    for (const scope of [owner, other]) {
      await allSettled(row.delete, { scope });
      expect(scope.getState(rows.$ids)).toEqual(['x', 'y']);
    }
  },
);

test.each(['filter', 'sortBy'])(
  'a %s refinement in another instance stops writing when the source owner is deleted',
  async mode => {
    const rows = model({ n: 0 }).instances;
    const first = readerFor(() => rows.filter(() => true));
    const second = readerFor(() => {
      const base = first.binding.current!;
      return mode === 'filter' ? base.filter(() => true) : base.sortBy(() => 0);
    });
    const scope = fork();
    await allSettled(first.readers.create, {
      scope,
      params: { id: 'a' },
    });
    await allSettled(second.readers.create, {
      scope,
      params: { id: 'b' },
    });
    await allSettled(rows.create, { scope, params: { id: 'x' } });
    const selected = second.binding.current!;
    await allSettled(selected.update, { scope, params: { n: 1 } });
    expect(scope.getState(rows.$state)).toEqual({ x: { n: 1 } });
    await allSettled(first.readers.delete, { scope, params: 'a' });
    await allSettled(first.readers.create, {
      scope,
      params: { id: 'a' },
    });
    await allSettled(selected.update, { scope, params: { n: 2 } });
    expect(scope.getState(rows.$state)).toEqual({ x: { n: 1 } });
    await allSettled(selected.delete, { scope });
    expect(scope.getState(rows.$ids)).toEqual(['x']);
  },
);

test.each([
  { action: 'update', state: { x: { n: 1 } }, ids: ['x'] },
  { action: 'delete', state: {}, ids: ['x'] },
  { action: 'at', state: { x: { n: 0 } }, ids: [] },
])(
  'a private selection blocks $action after its first owner is replaced',
  async ({ action, state, ids }) => {
    const shared = model({ n: 0 }).instances;
    const parents = model(({ created }) => {
      const rows = model({ n: 0 }).instances;
      sample({ clock: created, fn: () => ({ id: 'x' }), target: rows.create });
      const select = () => rows.filter(() => true);
      let base!: ReturnType<typeof select>;
      const Readers = model(({ id }) => {
        const write = createEvent();
        if (id === 'a') base = select();
        else {
          const refined = base.sortBy(() => 0).filter(() => true);
          if (action === 'update')
            sample({
              clock: write,
              fn: () => ({ n: 1 }),
              target: refined.update,
            });
          else if (action === 'delete')
            sample({ clock: write, target: refined.delete });
          else {
            const $id = refined.$ids.map(ids => ids[0] ?? null);
            sample({ clock: write, target: shared.at($id).instance.delete });
          }
        }
        return { write };
      });
      return { Readers, state: rows.$state };
    }).instances;
    const scope = fork();
    const { Readers } = parents.at('p').instance.models;
    await allSettled(shared.create, { scope, params: { id: 'x' } });
    await allSettled(parents.create, { scope, params: { id: 'p' } });
    await allSettled(Readers.instances.create, {
      scope,
      params: [{ id: 'a' }, { id: 'b' }],
    });
    await allSettled(Readers.instances.delete, { scope, params: 'a' });
    await allSettled(Readers.instances.create, { scope, params: { id: 'a' } });
    await allSettled(Readers.write, { scope, params: { id: 'b' } });
    expect(scope.getState(parents.$state).p!.state).toEqual({ x: { n: 0 } });
    expect(scope.getState(shared.$ids)).toEqual(['x']);

    // A new reader uses the replacement's selection.
    await allSettled(Readers.instances.create, { scope, params: { id: 'c' } });
    await allSettled(Readers.write, { scope, params: { id: 'c' } });
    expect(scope.getState(parents.$state).p!.state).toEqual(state);
    expect(scope.getState(shared.$ids)).toEqual(ids);
  },
);

test.each([
  { when: 'before', expected: [] },
  { when: 'during', expected: ['x'] },
  { when: 'after', expected: ['x'] },
])(
  'deleting through a refined id $when source owner deletion',
  async ({ when, expected }) => {
    const scope = fork();
    const rows = model({ n: 1 }).instances;
    const select = () => rows.filter(() => true);
    let base!: ReturnType<typeof select>;
    let remove!: () => void;
    const owners = model(({ $signal }) => {
      base = select();
      if (when === 'during') onAbort($signal, () => remove());
      return {};
    }).instances;
    const second = readerFor(() => base.sortBy(() => 0).filter(() => true));
    await allSettled(owners.create, { scope, params: { id: 'a' } });
    await allSettled(second.readers.create, { scope, params: { id: 'b' } });
    await allSettled(rows.create, { scope, params: { id: 'x' } });
    const $id = second.binding.current!.$ids.map(ids => ids[0] ?? null);
    remove = scopeBind(rows.at($id).instance.delete, { scope });
    if (when === 'before') remove();
    await allSettled(owners.delete, { scope, params: 'a' });
    if (when === 'after') remove();
    await allSettled(scope);
    expect(scope.getState(rows.$ids)).toEqual(expected);
  },
);

test('a binding stops reporting later deletions after the selection owner is released', async () => {
  const rows = model({ n: 1 }).instances;
  const first = readerFor(() => rows.filter(() => true));
  const second = readerFor(() => first.binding.current!.sortBy(() => 0));
  const scope = fork();
  await allSettled(first.readers.create, { scope, params: { id: 'a' } });
  await allSettled(second.readers.create, { scope, params: { id: 'b' } });
  await allSettled(rows.create, { scope, params: [{ id: 'x' }, { id: 'y' }] });
  const $id = second.binding.current!.$ids.map(ids => ids[0] ?? null);
  const row = rows.at($id).instance;
  const $seen = createStore(0).on(row.deleted, n => n + 1);
  await allSettled(rows.delete, { scope, params: 'x' });
  expect(scope.getState($seen)).toBe(1);
  expect(scope.getState(row.$id)).toBe('y');
  await allSettled(first.readers.delete, { scope, params: 'a' });
  await allSettled(rows.delete, { scope, params: 'y' });
  expect(scope.getState(rows.$ids)).toEqual([]);
  expect(scope.getState($seen)).toBe(1);
});

test('a selection cannot write through a released input of a source object', async () => {
  const rows = model({ n: 1 }).instances;
  const first = readerFor(() => createStore('x'));
  const scope = fork();
  await allSettled(first.readers.create, { scope, params: { id: 'a' } });
  const selection = rows.filter(
    { id: first.binding.current! },
    (_, key, id) => key.id === id,
  );
  await allSettled(rows.create, { scope, params: { id: 'x' } });
  expect(scope.getState(selection.$ids)).toEqual(['x']);
  await allSettled(first.readers.delete, { scope, params: 'a' });
  await allSettled(selection.update, { scope, params: { n: 2 } });
  await allSettled(selection.delete, { scope });
  expect(scope.getState(rows.$state)).toEqual({ x: { n: 1 } });
});

test.each(['filter', 'sortBy'])(
  'a skipped %s command leaves the released source collectible',
  async mode => {
    const scope = fork();
    const rows = model({ n: 1 }).instances;
    await allSettled(rows.create, { scope, params: { id: 'x' } });
    const first = readerFor(() => {
      const source = { id: 'x' };
      return { $source: createStore(source), ref: new WeakRef(source) };
    });
    const second = readerFor(() => {
      const { $source } = first.binding.current!;
      return mode === 'filter'
        ? rows.filter($source, (_, key, id) => key.id === id)
        : rows.sortBy({ key: $source }, () => 0);
    });
    await expectCollected(async () => {
      await allSettled(first.readers.create, { scope, params: { id: 'a' } });
      await allSettled(second.readers.create, { scope, params: { id: 'b' } });
      const { ref } = first.binding.current!;
      const selection = second.binding.current!;
      await allSettled(first.readers.delete, { scope, params: 'a' });
      await allSettled(selection.update, { scope, params: { n: 2 } });
      await allSettled(selection.delete, { scope });
      await allSettled(second.readers.delete, { scope, params: 'b' });
      delete first.binding.current;
      delete second.binding.current;
      return ref;
    });
    expect(scope.getState(rows.$state)).toEqual({ x: { n: 1 } });
  },
);

test('child allocation and spawn reject after a parent selector is released', async () => {
  const parents = model(() => ({
    Jobs: model(() => ({ runFx: createEffect(async () => 1) })),
  })).instances;
  const first = readerFor(() => createStore('x'));
  const scope = fork();
  await allSettled(parents.create, { scope, params: { id: 'x' } });
  await allSettled(first.readers.create, { scope, params: { id: 'a' } });
  const jobs = parents.at(first.binding.current!).instance.models.Jobs;
  const runFx = spawn(jobs.runFx);
  await allSettled(first.readers.delete, { scope, params: 'a' });
  const failure = { status: 'fail', value: { name: 'AbortError' } };
  expect(await allSettled(runFx, { scope })).toMatchObject(failure);
  expect(
    await allSettled(jobs.instances.addFx, { scope, params: {} }),
  ).toMatchObject(failure);
});

test.each(['child', 'ref'])(
  'a self-referencing %s only reacts during its owner lifetime in its fork',
  async mode => {
    const Rows = model({ parent: null as string | null });
    const readers = model(({ id }) => {
      if (mode === 'child')
        child({ parent: Rows, children: Rows, field: 'parent' });
      else ref({ from: Rows, to: Rows, field: 'parent' });
      if (id === 'fail') throw Error('rollback');
      return {};
    }).instances;
    const owner = fork();
    const rows = Rows.instances;
    async function removeParent(scope: Scope) {
      await allSettled(rows.set, {
        scope,
        params: [{ id: 'x' }, { id: 'y', payload: { parent: 'x' } }],
      });
      await allSettled(rows.rename, { scope, params: { from: 'x', to: 'z' } });
      const renamed = scope.getState(rows.$state).y?.parent;
      await allSettled(rows.delete, { scope, params: 'z' });
      return [renamed, scope.getState(rows.$state).y?.parent];
    }
    await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
    expect(await removeParent(owner)).toEqual([
      'z',
      mode === 'child' ? undefined : null,
    ]);
    expect(await removeParent(fork())).toEqual(['x', 'x']);
    await allSettled(readers.delete, { scope: owner, params: 'r' });
    expect(await removeParent(owner)).toEqual(['x', 'x']);
    await allSettled(readers.create, { scope: owner, params: { id: 'fail' } });
    expect(await removeParent(owner)).toEqual(['x', 'x']);
  },
);

function onAbort($signal: Store<AbortSignal>, run: () => void) {
  $signal.watch(signal => signal.addEventListener('abort', () => run()));
}

function rollbackReaders(
  mode: string,
  onStop: () => void,
  setup: (id: string) => void,
) {
  return model(({ id, $signal, created }) => {
    setup(id);
    if (id === mode) onAbort($signal, onStop);
    if (id === 'failed' && mode !== 'nested') throw Error('failed');
    const Jobs = model(({ id, $signal }) => {
      onAbort($signal, onStop);
      if (id === 'fail') throw Error('nested failure');
      return {};
    });
    if (id === 'failed')
      sample({
        clock: created,
        fn: () => ({ id: 'fail' }),
        target: Jobs.instances.create,
      });
    return { Jobs };
  }).instances;
}

test.each(['rollback', 'delete', 'active'])(
  'an abort callback checks the lifetime of a sibling selector (%s)',
  async mode => {
    const scope = fork();
    const rows = model({ value: 0 }).instances;
    const projects = model(() => ({
      Jobs: model(() => ({ runFx: createEffect(() => 1) })),
    })).instances;
    let $id!: Store<string>;
    const tick = createEvent();
    const send = scopeBind(
      () => {
        rows.at($id).instance.delete();
        tick();
      },
      { scope },
    );
    const readers = model(({ id, $signal }) => {
      if (id === 'owner') $id = createStore('x');
      if (id === 'trigger') {
        onAbort($signal, send);
        if (mode === 'rollback') throw Error('failed');
      }
      return {};
    }).instances;
    await allSettled(rows.create, {
      scope,
      params: [{ id: 'x' }, { id: 'y' }],
    });
    await allSettled(projects.create, { scope, params: { id: 'x' } });
    await allSettled(readers.create, {
      scope,
      params: [{ id: 'owner' }, { id: 'trigger' }],
    });
    if (mode === 'rollback') {
      expect(scope.getState(rows.$ids)).toEqual(['x', 'y']);
      return;
    }
    const jobs = projects.at($id).instance.models.Jobs;
    const runFx = spawn(jobs.runFx);
    const $results = createStore<string[]>([])
      .on([jobs.instances.addFx.done, runFx.done], list => [...list, 'ok'])
      .on([jobs.instances.addFx.fail, runFx.fail], (list, { error }) => [
        ...list,
        error instanceof Error ? error.name : 'unknown',
      ]);
    const selected = rows.filter(
      $id.map(id => id),
      (_, key, id) => key === 'x' && id === 'y',
    );
    sample({
      clock: tick,
      target: [selected.delete, jobs.instances.addFx, runFx],
    });
    await allSettled(readers.delete, {
      scope,
      params: mode === 'active' ? ['trigger'] : ['owner', 'trigger'],
    });
    expect(scope.getState(rows.$ids)).toEqual(
      mode === 'active' ? [] : ['x', 'y'],
    );
    expect(scope.getState($results)).toEqual(
      mode === 'active' ? ['ok', 'ok'] : ['AbortError', 'AbortError'],
    );
  },
);

function sharedObjectCommands(scope: Scope) {
  const Products = model({ n: 1 });
  const Orders = model({ n: 1 });
  const Notes = model({ n: 1 });
  async function seed() {
    for (const rows of [Products, Orders, Notes])
      await allSettled(rows.instances.create, { scope, params: { id: 'x' } });
  }
  function bind() {
    const extended = Products.api({ discard: () => null });
    const group = union({ Orders });
    const document = normalize(Notes, {});
    return scopeBind(
      () => {
        extended.discard({ id: 'x' });
        group.instances.delete({ kind: 'Orders', id: 'x' });
        document.set([]);
      },
      { scope },
    );
  }
  function ids() {
    return {
      api: scope.getState(Products.instances.$ids),
      union: scope.getState(Orders.instances.$ids),
      normalize: scope.getState(Notes.instances.$ids),
    };
  }
  return { seed, bind, ids };
}

test('object commands on shared models stop writing when their owner fork is collected', async () => {
  const scope = fork();
  const { seed, bind, ids } = sharedObjectCommands(scope);
  const { readers, binding } = readerFor(bind);
  await seed();
  await expectReaderCollected(readers, async () => {
    binding.current!();
    await allSettled(scope);
    expect(ids()).toEqual({ api: ['x'], union: ['x'], normalize: ['x'] });
  });
  await seed();
  binding.current!();
  await allSettled(scope);
  expect(ids()).toEqual({ api: ['x'], union: ['x'], normalize: ['x'] });
});

test.each(['first', 'second'] as const)(
  'inherited api commands keep their own lifetimes when the %s owner fork is collected',
  async collected => {
    const Root = model(
      { calls: '' },
      { base: row => ({ calls: row.calls + 'R' }) },
    );
    const first = readerFor(() =>
      Root.api({ appendA: row => ({ calls: row.calls + 'A' }) }),
    );
    const second = readerFor(() =>
      first.binding.current!.api({
        appendB: row => ({ calls: row.calls + 'B' }),
      }),
    );
    const run = createEvent();
    async function calls() {
      const scope = live;
      await allSettled(Root.instances.set, { scope, params: [{ id: 'x' }] });
      await allSettled(run, { scope });
      return scope.getState(Root.instances.$state).x?.calls;
    }

    // The base command is shared. A keeps its own owner, while the
    // newly added B requires both the first and the second owner.
    const live = fork();
    await expectCollected(async () => {
      const owner = fork();
      await allSettled(first.readers.create, {
        scope: collected === 'first' ? owner : live,
        params: { id: 'a' },
      });
      await allSettled(second.readers.create, {
        scope: collected === 'second' ? owner : live,
        params: { id: 'b' },
      });
      const row = second.binding.current!.instances.at('x');
      sample({ clock: run, target: [row.base, row.appendA, row.appendB] });
      expect(await calls()).toBe(collected === 'first' ? 'R' : 'RA');
      return new WeakRef(owner);
    }, 1);
    expect(await calls()).toBe(collected === 'first' ? 'R' : 'RA');
    if (collected === 'first')
      await allSettled(second.readers.delete, { scope: live, params: 'b' });
    else await allSettled(first.readers.delete, { scope: live, params: 'a' });
    expect(await calls()).toBe('R');
  },
);

test('a closing normalizer skips document mapping but still reports command attempts', async () => {
  const Rows = model({ n: 1 });
  const scope = fork();
  const id = vi.fn((key: string) => key);
  const makeDocument = () => normalize(Rows, { id, data: () => ({ n: 2 }) });
  let document!: ReturnType<typeof makeDocument>;
  const readers = model(({ $signal }) => {
    document = makeDocument();
    const send = scopeBind(
      () => {
        document.set(['x']);
        document.upsert('y');
      },
      { scope },
    );
    onAbort($signal, send);
    return {};
  }).instances;
  await allSettled(readers.create, { scope, params: { id: 'r' } });
  const $count = createStore(0).on([document.set, document.upsert], n => n + 1);
  await allSettled(readers.delete, { scope, params: 'r' });
  expect(scope.getState($count)).toBe(2);
  expect(id).not.toHaveBeenCalled();
  expect(scope.getState(Rows.instances.$ids)).toEqual([]);
});

const siblingAbortModes = ['delete', 'rollback', 'active'] as const;

async function runOnSiblingAbort(
  scope: Scope,
  mode: (typeof siblingAbortModes)[number],
  bind: () => () => void,
) {
  let remove!: () => void;
  const readers = model(({ id, $signal }) => {
    if (id === 'trigger') onAbort($signal, () => remove());
    if (id === 'owner') remove = bind();
    if (id === 'fail') throw Error('rollback');
    return {};
  }).instances;
  const batch = [{ id: 'trigger' }, { id: 'owner' }];
  if (mode === 'rollback') batch.push({ id: 'fail' });
  await allSettled(readers.create, { scope, params: batch });
  if (mode !== 'rollback')
    await allSettled(readers.delete, {
      scope,
      params: mode === 'active' ? ['trigger'] : ['trigger', 'owner'],
    });
}

test.each(siblingAbortModes)(
  'an abort listener can use shared object commands only while their owner is live (%s)',
  async mode => {
    const scope = fork();
    const { seed, bind, ids } = sharedObjectCommands(scope);
    await seed();
    await runOnSiblingAbort(scope, mode, bind);
    const expected = mode === 'active' ? [] : ['x'];
    expect(ids()).toEqual({
      api: expected,
      union: expected,
      normalize: expected,
    });
  },
);

test.each(siblingAbortModes)(
  'saved commands check the binding owner even with shared inputs (%s)',
  async mode => {
    const scope = fork();
    const rows = model({ value: 0 }).instances;
    const tasks = model(() => ({})).instances;
    const $id = createStore('x');
    await allSettled(rows.create, {
      scope,
      params: [{ id: 'x' }, { id: 'y' }, { id: 'z' }],
    });
    await allSettled(tasks.create, { scope, params: { id: 'x' } });
    await runOnSiblingAbort(scope, mode, () => {
      const row = rows.at($id).instance;
      const task = tasks.at($id).instance;
      const plain = rows.filter((_, id) => id === 'y').delete;
      const reactive = rows.filter(
        $id,
        (_, key, id) => key === 'x' && id === 'z',
      ).delete;
      return scopeBind(
        () => {
          row.delete();
          task.delete();
          plain();
          reactive();
        },
        { scope },
      );
    });
    expect(scope.getState(rows.$ids)).toEqual(
      mode === 'active' ? [] : ['x', 'y', 'z'],
    );
    expect(scope.getState(tasks.$ids)).toEqual(mode === 'active' ? [] : ['x']);
  },
);

test.each([true, false])(
  'a selection first read during abort cannot address another row (preloaded=%s)',
  async preloaded => {
    const rows = model({ value: 0 }).instances;
    const scope = fork();
    const readers = model(({ $signal }) => {
      const selected = rows.filter(() => true);
      if (preloaded) void selected.$ids;
      onAbort(
        $signal,
        scopeBind(
          () => {
            const $id = selected.$ids.map(ids => ids[0] ?? null);
            rows.at($id).instance.delete();
          },
          { scope },
        ),
      );
      return {};
    }).instances;
    await allSettled(rows.create, { scope, params: { id: 'x' } });
    await allSettled(readers.create, { scope, params: { id: 'r' } });
    await allSettled(readers.delete, { scope, params: 'r' });
    expect(scope.getState(rows.$ids)).toEqual(['x']);
  },
);

test.each([false, true])(
  'deleted reads the last selection even on first read (preloaded=%s)',
  async preloaded => {
    const rows = model({ n: 1 }).instances;
    let $ids!: Store<readonly string[]>;
    const readers = model(({ deleted }) => {
      $ids = rows.filter(() => true).$ids;
      return { last: sample({ clock: deleted, source: $ids }) };
    });
    const $last = createStore<readonly string[] | null>(null).on(
      readers.outputs.last,
      (_, { payload }) => payload,
    );
    const scope = fork();
    await allSettled(rows.create, { scope, params: { id: 'x' } });
    await allSettled(readers.instances.create, { scope, params: { id: 's' } });
    if (preloaded) expect(scope.getState($ids)).toEqual(['x']);
    await allSettled(readers.instances.delete, { scope, params: 's' });
    expect(scope.getState($last)).toEqual(['x']);
    expect(scope.getState($ids)).toEqual([]);
  },
);

test('deleted can be the first reader of a selection materialized after creation', async () => {
  const rows = model({ n: 1 }).instances;
  const select = () => rows.filter(() => true);
  let selected!: ReturnType<typeof select>;
  let closing!: Context['deleted'];
  const readers = model(({ deleted }) => {
    selected = select();
    closing = deleted;
    return {};
  }).instances;
  const scope = fork();
  await allSettled(rows.create, { scope, params: { id: 'x' } });
  await allSettled(readers.create, { scope, params: { id: 's' } });
  const $last = createStore<string[] | null>(null);
  sample({ clock: closing, source: selected.$ids, target: $last });
  await allSettled(readers.delete, { scope, params: 's' });
  expect(scope.getState($last)).toEqual(['x']);
  expect(scope.getState(selected.$ids)).toEqual([]);
  const $fallback = selected.$ids.map(ids => ids[0] ?? 'x');
  const stale = rows.at($fallback).instance;
  expect(scope.getState(stale.$id)).toBeNull();
  await allSettled(stale.delete, { scope });
  expect(scope.getState(rows.$ids)).toEqual(['x']);
});

test.each([false, true])(
  'address cleanup sees an empty sibling selection (preloaded=%s)',
  async preloaded => {
    const rows = model({ n: 1 }).instances;
    const select = () => rows.filter(() => true);
    let selected!: ReturnType<typeof select>;
    let $id!: Store<string | null>;
    const readers = model(() => {
      $id = rows.at('x').instance.$id;
      selected = select();
      return {};
    }).instances;
    const scope = fork();
    await allSettled(rows.create, { scope, params: { id: 'x' } });
    await allSettled(readers.create, { scope, params: { id: 's' } });
    const $count = selected.$ids.map(ids => ids.length);
    const $view = combine({ id: $id, count: $count });
    const $record = createStore(-1);
    sample({ clock: $id.updates, source: $count, target: $record });
    expect(scope.getState($id)).toBe('x');
    if (preloaded) expect(scope.getState($count)).toBe(1);
    await allSettled(readers.delete, { scope, params: 's' });
    expect(scope.getState($record)).toBe(0);
    expect(scope.getState($count)).toBe(0);
    expect(scope.getState($view)).toEqual({ id: null, count: 0 });
  },
);

test('deleted reads the last projection before the binding is released', async () => {
  const rows = model({ value: 0 }).instances;
  const scope = fork();
  const remove = scopeBind(rows.delete, { scope });
  const readers = model(({ deleted, $signal }) => {
    const $row = rows.at('x').instance.$state;
    onAbort($signal, () => remove('x'));
    return { current: $row, last: sample({ clock: deleted, source: $row }) };
  });
  const $last = createStore<number[]>([]).on(
    readers.outputs.last,
    (log, { payload }) => [...log, payload?.value ?? -1],
  );
  await allSettled(rows.create, {
    scope,
    params: { id: 'x', payload: { value: 1 } },
  });
  await allSettled(readers.instances.create, {
    scope,
    params: { id: 'reader' },
  });
  expect(scope.getState(readers.instances.$state).reader?.current?.value).toBe(
    1,
  );
  await allSettled(readers.instances.delete, { scope, params: 'reader' });
  expect(scope.getState($last)).toEqual([1]);
});

test.each(['first', 'last', 'nested'])(
  'deletion detaches closing samples before the %s abort callback',
  async mode => {
    const scope = fork();
    const tick = createEvent();
    const send = scopeBind(tick, { scope });
    const rows = model({ value: 0 }).instances;
    const readers = model(({ id, $signal, created }) => {
      if (id === 'trigger') onAbort($signal, send);
      function listen() {
        sample({
          clock: tick,
          fn: () => (id === 'active' ? 'remove' : 'keep'),
          target: rows.delete,
        });
      }
      const Child = model(() => {
        listen();
        return {};
      });
      if (id !== 'trigger') {
        if (mode === 'nested')
          sample({
            clock: created,
            fn: () => ({ id: 'c' }),
            target: Child.instances.create,
          });
        else listen();
      }
      return { Child };
    }).instances;
    await allSettled(rows.create, {
      scope,
      params: [{ id: 'keep' }, { id: 'remove' }],
    });
    await allSettled(readers.create, {
      scope,
      params: [{ id: 'trigger' }, { id: 'owner' }, { id: 'active' }],
    });
    const ids = mode === 'first' ? ['trigger', 'owner'] : ['owner', 'trigger'];
    await allSettled(readers.delete, { scope, params: ids });
    expect(scope.getState(readers.$ids)).toEqual(['active']);
    expect(scope.getState(rows.$ids)).toEqual(['keep']);
  },
);

test.each(['first', 'failed', 'nested'])(
  'rollback detaches sibling samples before aborting the %s instance',
  async mode => {
    const scope = fork();
    const tick = createEvent();
    const send = scopeBind(tick, { scope });
    const other = model({ value: 0 }).instances;
    const readers = rollbackReaders(mode, send, id => {
      if (id === 'owner' || id === 'live')
        sample({
          clock: tick,
          fn: () => (id === 'live' ? 'remove' : 'keep'),
          target: other.delete,
        });
    });
    await allSettled(other.create, {
      scope,
      params: [{ id: 'keep' }, { id: 'remove' }],
    });
    await allSettled(readers.create, { scope, params: { id: 'live' } });
    await allSettled(readers.create, {
      scope,
      params: [{ id: 'first' }, { id: 'owner' }, { id: 'failed' }],
    });
    expect(scope.getState(readers.$ids)).toEqual(['live']);
    expect(scope.getState(other.$ids)).toEqual(['keep']);
  },
);

test('a failed description detaches sample links before abort callbacks run', async () => {
  const tick = createEvent();
  const increment = createEvent();
  const $count = createStore(0).on(increment, n => n + 1);
  const $ticks = createStore(0).on(tick, n => n + 1);
  const other = fork();
  const send = scopeBind(tick, { scope: other });
  const rows = model(({ id, $signal }) => {
    sample({ clock: tick, target: increment });
    onAbort($signal, send);
    if (id === 'a') throw Error('failed description');
    return {};
  }).instances;
  await allSettled(rows.create, { scope: fork(), params: { id: 'a' } });
  expect(other.getState($ticks)).toBe(1);
  expect(other.getState($count)).toBe(0);
});

test.each(['child', 'ref'])(
  'an abort during failed creation cannot apply a local %s in another fork',
  async kind => {
    const Parents = model({ n: 1 });
    const Rows = model({ parent: null as string | null });
    const other = fork();
    const remove = scopeBind(Parents.instances.delete, { scope: other });
    const readers = model(({ id, $signal }) => {
      if (kind === 'child')
        child({ parent: Parents, children: Rows, field: 'parent' });
      else ref({ from: Rows, to: Parents, field: 'parent' });
      onAbort($signal, () => remove('x'));
      if (id === 'a') throw Error('failed description');
      return {};
    }).instances;
    await allSettled(Parents.instances.create, {
      scope: other,
      params: { id: 'x' },
    });
    await allSettled(Rows.instances.create, {
      scope: other,
      params: { id: 'y', payload: { parent: 'x' } },
    });
    await allSettled(readers.create, { scope: fork(), params: { id: 'a' } });
    expect(other.getState(Parents.instances.$ids)).toEqual([]);
    expect(other.getState(Rows.instances.$state)).toEqual({
      y: { parent: 'x' },
    });
  },
);

test.each(['first', 'failed', 'nested'])(
  'rollback closes sibling relations before aborting the %s instance',
  async mode => {
    const Rows = model({ parent: null as string | null });
    const rows = Rows.instances;
    const scope = fork();
    const remove = scopeBind(rows.delete, { scope });
    const readers = rollbackReaders(
      mode,
      () => remove('x'),
      id => {
        if (id === 'owner')
          child({ parent: Rows, children: Rows, field: 'parent' });
      },
    );
    await allSettled(rows.create, {
      scope,
      params: [{ id: 'x' }, { id: 'y', payload: { parent: 'x' } }],
    });
    await allSettled(readers.create, {
      scope,
      params: [{ id: 'first' }, { id: 'owner' }, { id: 'failed' }],
    });
    expect(scope.getState(readers.$ids)).toEqual([]);
    expect(scope.getState(rows.$ids)).toEqual(['y']);
  },
);

test.each(['before', 'after', 'stopped', 'rollback', 'sibling'])(
  'self-relations close independently of abort listeners (%s)',
  async mode => {
    const Rows = model({ parent: null as string | null });
    const rows = Rows.instances;
    const scope = fork();
    const remove = scopeBind(rows.delete, { scope });
    const readers = model(({ id, $signal }) => {
      const listen = () =>
        $signal.watch(signal => {
          signal.addEventListener('abort', event => {
            if (mode === 'stopped' || mode === 'rollback')
              event.stopImmediatePropagation();
            else remove('x');
          });
        });
      if (mode === 'sibling' && id === 'first') {
        listen();
        return {};
      }
      if (mode !== 'after' && mode !== 'sibling') listen();
      child({ parent: Rows, children: Rows, field: 'parent' });
      if (mode === 'after') listen();
      if (mode === 'rollback') throw Error('rollback');
      return {};
    }).instances;
    const ids = mode === 'sibling' ? ['first', 'owner'] : ['owner'];
    await allSettled(rows.create, {
      scope,
      params: [{ id: 'x' }, { id: 'y', payload: { parent: 'x' } }],
    });
    await allSettled(readers.create, {
      scope,
      params: ids.map(id => ({ id })),
    });
    await allSettled(readers.delete, { scope, params: ids });
    if (mode === 'stopped' || mode === 'rollback') remove('x');
    expect(scope.getState(rows.$ids)).toEqual(['y']);
  },
);

test.each(['global', 'fork'])(
  'a late reference index follows changes in the reading %s graph',
  async mode => {
    const Rows = model({ parent: null as string | null });
    const Parents = model({ n: 1 });
    const { readers, binding } = readerFor(() =>
      ref({ from: Rows, to: Parents, field: 'parent' }),
    );
    const scope = mode === 'fork' ? fork() : undefined;
    if (scope) await allSettled(readers.create, { scope, params: { id: 'r' } });
    else readers.create({ id: 'r' });
    const parents = Parents.instances;
    const rows = Rows.instances;
    const config = scope ? { scope } : { safe: true };
    const create = scopeBind(parents.create, config);
    const upsert = scopeBind(rows.upsert, config);
    create([{ id: 'x' }, { id: 'y' }]);
    upsert({ id: 'r', payload: { parent: 'x' } });
    const $index = binding.current!.$idsByTarget;
    const read = <T>(store: Store<T>) =>
      scope ? scope.getState(store) : store.getState();
    expect(read($index)).toEqual({ x: ['r'] });
    const parent = parents.at(
      $index.map(index => Object.keys(index)[0] ?? null),
    );
    upsert({ id: 'r', payload: { parent: 'y' } });
    expect(read($index)).toEqual({ y: ['r'] });
    scopeBind(parent.instance.delete, config)();
    expect(read(parents.$ids)).toEqual(['x']);
    expect(read(rows.$state).r?.parent).toBeNull();
  },
);

test('a saved union store releases rows present before its owner was created', async () => {
  const Rows = model({ n: 1 });
  const { readers, binding } = readerFor(
    () => union({ Rows }).instances.$state,
  );
  const owner = fork();
  await expectCollected(async () => {
    Rows.instances.create({ id: 'x' });
    await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
    const row = Rows.instances.$state.getState().x!;
    expect(binding.current!.getState()).toEqual({ Rows: {} });
    await allSettled(readers.delete, { scope: owner, params: 'r' });
    Rows.instances.delete('x');
    return new WeakRef(row);
  });
  expect(binding.current!.getState()).toEqual({ Rows: {} });
});

test('relations between shared roots stay inside the owning fork', async () => {
  const M = model({ v: 0 }),
    N = model({ parent: '' });
  const { readers, binding } = readerFor(() => ({
    group: union({ M }),
    relation: child({ parent: M, children: N, field: 'parent' }),
  }));
  const owner = fork(),
    scope = fork();
  await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
  const { group, relation } = binding.current!;
  expect(scope.getState(group.instances.$state)).toEqual({ M: {} });
  expect(scope.getState(relation.$idsByParent)).toEqual({});
  await allSettled(M.instances.create, { scope, params: { id: 'x' } });
  await allSettled(N.instances.create, {
    scope,
    params: { id: 'y', payload: { parent: 'x' } },
  });
  expect(scope.getState(group.instances.$state)).toEqual({
    M: {},
  });
  expect(scope.getState(relation.$idsByParent)).toEqual({});
  expect(owner.getState(relation.$idsByParent)).toEqual({});
});

test.each(['before', 'after', 'global'])(
  'a saved binding releases the global row (%s)',
  async when => {
    const rows = model({ n: 1 }).instances;
    const owner = fork();
    const { readers, binding } = readerFor(() => rows.at('x').instance.$state);
    const stores: Store<{ n: number } | null>[] = [];
    async function cycle() {
      if (when !== 'after') rows.create({ id: 'x' });
      if (when === 'global') readers.create({ id: 'r' });
      else
        await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
      const $row = binding.current!;
      stores.push($row);
      if (when === 'after') {
        expect($row.getState()).toBeNull();
        rows.create({ id: 'x' });
      }
      const value = rows.$state.getState().x!;
      expect($row.getState()).toBe(when === 'global' ? value : null);
      const ref = new WeakRef(value);
      if (when === 'global') readers.delete('r');
      else await allSettled(readers.delete, { scope: owner, params: 'r' });
      rows.delete('x');
      return ref;
    }
    await expectCollected(cycle);
    expect(stores.map($row => $row.getState())).toEqual([null, null]);
    await allSettled(owner);
  },
);

test('reading shared selectors elsewhere keeps reactions and child cascades local', async () => {
  const M = model({ v: 0 }),
    N = model({ parent: '' });
  const reported = createEvent<string[]>();
  const $history = createStore<string[][]>([]).on(reported, (s, v) => [
    ...s,
    v,
  ]);
  const owner = fork(),
    other = fork();
  const { readers, binding } = readerFor(() => {
    const relation = child({ parent: M, children: N, field: 'parent' });
    const $ids = M.instances.$ids.map(ids => ids.slice());
    sample({ clock: $ids, target: reported });
    return { relation, $ids };
  });
  await allSettled(readers.create, { scope: owner, params: { id: 'r' } });
  for (const scope of [owner, other]) {
    const { relation, $ids } = binding.current!;
    expect(scope.getState($ids)).toEqual([]);
    expect(scope.getState(relation.$idsByParent)).toEqual({});
    await allSettled(M.instances.create, { scope, params: { id: 'x' } });
    await allSettled(N.instances.create, {
      scope,
      params: { id: 'y', payload: { parent: 'x' } },
    });
    expect(scope.getState($ids)).toEqual(scope === owner ? ['x'] : []);
    expect(scope.getState(relation.$idsByParent)).toEqual(
      scope === owner ? { x: ['y'] } : {},
    );
    await allSettled(M.instances.delete, { scope, params: 'x' });
    expect(scope.getState($history)).toEqual(
      scope === owner ? [['x'], []] : [],
    );
    expect(scope.getState(N.instances.$ids)).toEqual(
      scope === owner ? [] : ['y'],
    );
  }
});

const projectionCases: {
  kind: string;
  read: (fixture: ReturnType<typeof extensionFixture>) => Store<unknown>;
  initial: object;
  empty: object | null;
}[] = [
  {
    kind: 'computed',
    read: ({ prior }) => computed(prior, value => value),
    initial: { x: { n: 1 } },
    empty: {},
  },
  {
    kind: 'union',
    read: ({ base, prior }) => union({ base, prior }).instances.$state,
    initial: { base: { x: { n: 1 } }, prior: { x: { n: 1 } } },
    empty: { base: {}, prior: {} },
  },
  {
    kind: 'filter',
    read: ({ prior }) => prior.instances.filter(() => true).$state,
    initial: { x: { n: 1 } },
    empty: {},
  },
  {
    kind: 'at',
    read: ({ prior }) => prior.instances.at('x').instance.$state,
    initial: { n: 1 },
    empty: null,
  },
];

test.each(projectionCases)(
  'a retained $kind projection releases its initial global row',
  async ({ read, initial, empty }) => {
    const retained: Store<unknown>[] = [];
    await expectCollected(async () => {
      const fixture = extensionFixture();
      const { base, source } = fixture;
      base.instances.create({ id: 'x' });
      source.create({ id: 's' });
      const row = base.instances.$state.getState().x!;
      const $projection = read(fixture);
      retained.push($projection);
      expect($projection.getState()).toEqual(initial);
      source.delete('s');
      base.instances.delete('x');
      return new WeakRef(row);
    });
    for (const $projection of retained) {
      expect($projection.defaultState).toEqual(empty);
      expect($projection.getState()).toEqual(empty);
    }
  },
);

test('extension bindings never subscribe to writes in an unrelated fork', async () => {
  const fixture = extensionFixture();
  const { base, source } = fixture;
  const owner = fork();
  async function writeInFreshFork() {
    const scope = fork();
    await allSettled(base.instances.create, { scope, params: { id: 'x' } });
    expect(scope.getState(base.instances.$ids)).toEqual(['x']);
    return Object.keys(registry(scope)).length;
  }
  const baseline = await writeInFreshFork();
  for (let i = 0; i < 10; i++) {
    await allSettled(source.create, { scope: owner, params: { id: 's' } });
    fixture.prior.instances.at('x');
    expect(await writeInFreshFork()).toBe(baseline);
    await allSettled(source.delete, { scope: owner, params: 's' });
    const late = fixture.prior.instances.at('y').instance;
    expect(owner.getState(late.$state)).toBeNull();
  }
  expect(await writeInFreshFork()).toBe(baseline);
});

test.each(projectionCases)(
  'a long-lived fork releases cached $kind values on every disposal',
  async ({ read, initial }) => {
    const fixture = extensionFixture();
    const { base, source } = fixture;
    const scope = fork({ values: [base.instances.seed({ x: { n: 1 } })] });
    async function cycle() {
      await allSettled(source.create, { scope, params: { id: 's' } });
      expect(scope.getState(read(fixture))).toEqual(initial);
      await allSettled(source.delete, { scope, params: 's' });
      return Object.keys(registry(scope)).length;
    }
    const baseline = await cycle();
    for (let i = 0; i < 5; i++) expect(await cycle()).toBe(baseline);
  },
);
