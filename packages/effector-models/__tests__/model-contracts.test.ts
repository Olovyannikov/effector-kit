import {
  allSettled,
  clearNode,
  createEvent,
  createStore,
  fork,
  sample,
  scopeBind,
  serialize,
} from 'effector';
import { inspect } from 'effector/inspect';
import { expect, test } from 'vitest';
import { model, computed, child, ref, normalize, union } from '../lib';

test('a shared clock traverses only listeners active in the sending fork', () => {
  const clock = createEvent();
  const receive = createEvent();
  const $calls = createStore(0).on(receive, n => n + 1);
  const rows = model(() => {
    sample({ clock, target: receive, batch: false });
    return {};
  }).instances;
  const scope = fork(),
    other = fork();
  scopeBind(rows.create, { scope })({ id: 'local' });
  function visits() {
    let count = 0;
    const stop = inspect({ scope, fn: () => count++ });
    try {
      scopeBind(clock, { scope })();
    } finally {
      stop();
    }
    return count;
  }
  const baseline = visits();
  scopeBind(rows.create, { scope: other })(
    Array.from({ length: 100 }, (_, i) => ({ id: String(i) })),
  );
  expect(visits()).toBe(baseline);
  expect(scope.getState($calls)).toBe(2);
  expect(other.getState($calls)).toBe(0);
  scopeBind(clock, { scope: other })();
  expect(other.getState($calls)).toBe(100);
});

test('instance projections never subscribe or write in a foreign scope', () => {
  const rows = model({ n: 1 }).instances;
  const bind = () => ({
    row: rows.at('x').instance,
    positive: rows.filter(row => row.n > 0),
  });
  let local!: ReturnType<typeof bind>;
  const owners = model(() => {
    local = bind();
    return {};
  }).instances;
  const a = fork(),
    b = fork();
  scopeBind(owners.create, { scope: a })({ id: 'owner' });
  for (const scope of [a, b]) scopeBind(rows.create, { scope })({ id: 'x' });
  expect(a.getState(local.row.$state)).toEqual({ n: 1 });
  expect(b.getState(local.row.$state)).toBeNull();
  expect(b.getState(local.row.$id)).toBeNull();
  expect(b.getState(local.positive.$ids)).toEqual([]);
  scopeBind(local.row.delete, { scope: b })();
  scopeBind(local.positive.delete, { scope: b })();
  expect(b.getState(rows.$ids)).toEqual(['x']);
  scopeBind(local.row.delete, { scope: a })();
  expect(a.getState(rows.$ids)).toEqual([]);
});

test('outputs are read only before creation and nested commands retain their names', async () => {
  const scope = fork();
  const rows = model(() => {
    const edit = createEvent<string>();
    return {
      edit,
      edited: edit.map(x => x),
      Tasks: model(() => ({ map: createEvent() })),
    };
  });
  const row = rows.instances.at('r');
  const out = row.outputs.edited;
  expect(Reflect.get(out, 'targetable')).toBe(false);
  const calls = createStore<string[]>([]).on(out, (xs, x) => [...xs, x]);
  const tasks = row.instance.models.Tasks;
  const map = tasks.map;
  await allSettled(rows.instances.create, { scope, params: { id: 'r' } });
  await allSettled(row.edit, { scope, params: 'ok' });
  expect(row.outputs.edited).toBe(out);
  expect(tasks.map).toBe(map);
  expect(scope.getState(calls)).toEqual(['ok']);
});

test('reset needs an address and resetAll resets the whole model', async () => {
  const scope = fork();
  const data = model({ n: 0 }).instances;
  const proc = model(({ reset }) => {
    const edit = createEvent();
    return {
      edit,
      n: createStore(0)
        .on(edit, n => n + 1)
        .reset(reset),
    };
  });
  await allSettled(data.create, {
    scope,
    params: { id: 'a', payload: { n: 2 } },
  });
  await allSettled(proc.instances.create, { scope, params: { id: 'a' } });
  await allSettled(proc.edit, { scope, params: { id: ['a', 'a'] } });
  await allSettled(proc.edit, { scope, params: [{ id: 'a' }, { id: 'a' }] });
  Reflect.apply(scopeBind(data.reset, { scope }), null, []);
  Reflect.apply(scopeBind(proc.instances.reset, { scope }), null, []);
  expect(scope.getState(data.$state).a?.n).toBe(2);
  expect(scope.getState(proc.instances.$state).a?.n).toBe(3);
  await allSettled(data.resetAll, { scope });
  await allSettled(proc.instances.resetAll, { scope });
  expect(scope.getState(data.$state).a?.n).toBe(0);
  expect(scope.getState(proc.instances.$state).a?.n).toBe(0);
});

test('a seed can initialize a fork but cannot write to it', () => {
  const rows = model({ n: 0 }).instances;
  const seed = rows.seed({ a: { n: 1 } });
  const scope = fork({ values: [seed] });
  const put = createEvent();
  seed[0].on(put, () => rows.seed({ b: { n: 2 } })[1]);
  scopeBind(put, { scope })();
  expect(scope.getState(rows.$ids)).toEqual(['a']);
});
test('bindings are stable within each interface and owner', () => {
  const base = model({ n: 0 });
  const extended = base.api({ add: s => s });
  const fn = model(() => ({}));
  const key = createStore('x');
  for (const i of [base.instances, fn.instances]) {
    expect(i.at('x')).toBe(i.at('x'));
    expect(i.at(key)).toBe(i.at(key));
  }
  expect(extended.instances.at('x')).not.toBe(base.instances.at('x'));
});
test('a document verifies relation ownership and reconciles only supplied lists', async () => {
  const scope = fork();
  const parent = model({ label: '' }),
    other = model({ label: '' });
  const items = model({ owner: null as string | null, n: 0 });
  const link = child({ parent, children: items, field: 'owner' });
  expect(() => ref({ from: items, field: 'owner', to: parent })).toThrow(
    /owner/,
  );
  expect(() => normalize(other, { nested: { items: link } })).toThrow(/parent/);
  const doc = normalize(parent.api({}), { nested: { items: link } });
  const errors = createStore(0).on(doc.failed, n => n + 1);
  await allSettled(doc.set, {
    scope,
    params: [
      { id: 'a', items: [{ id: 'x', n: 7 }, { id: 'y' }] },
      { id: 'b', items: [{ id: 'z' }] },
    ],
  });
  const start = scope.getState(parent.instances.$state);
  await allSettled(doc.upsert, {
    scope,
    params: [
      { id: 'a', label: 'bad', items: [{ id: 'x' }] },
      { id: 'b', items: [{ id: 'x' }] },
    ],
  });
  expect(scope.getState(errors)).toBe(1);
  expect(scope.getState(parent.instances.$state)).toBe(start);
  await allSettled(doc.reconcile, {
    scope,
    params: [
      { id: 'a', items: [] },
      { id: 'b', items: [{ id: 'x' }] },
    ],
  });
  expect(scope.getState(items.instances.$state)).toEqual({
    x: { owner: 'b', n: 7 },
  });
  await allSettled(doc.reconcile, {
    scope,
    params: { id: 'b', label: 'keep' },
  });
  expect(scope.getState(items.instances.$ids)).toEqual(['x']);
});
test('union membership is captured at declaration', () => {
  const a = model({ n: 1 }),
    b = model({ n: 2 });
  const members = { row: a };
  const group = union(members);
  members.row = b;
  expect(group.models.row).toBe(a);
  expect(Object.isFrozen(group.models)).toBe(true);
});
test('invalid replacement preserves data, aliases are ignored, hydration validates the root', async () => {
  const scope = fork();
  const rows = model({ n: 1 }, {}, { name: 'items' }).instances;
  await allSettled(rows.create, { scope, params: { id: 'a' } });
  const before = scope.getState(rows.$state);
  for (const bad of [
    { ids: ['a', 'a'], instances: before },
    { ids: [], instances: before },
    { ids: ['a'], instances: { a: null } },
    { ids: ['a'], instances: before, lastId: -1 },
  ]) {
    Reflect.apply(scopeBind(rows.restore, { scope }), null, [bad]);
    expect(scope.getState(rows.$state)).toBe(before);
    const client = fork({ values: { items: bad } });
    expect(() => client.getState(rows.$state)).toThrow(/snapshot/);
  }
});
test('functional snapshots share unchanged rows and reject inconsistent roots', () => {
  const rows = model(
    () => {
      const edit = createEvent();
      return { edit, n: createStore(0).on(edit, n => n + 1) };
    },
    { name: 'jobs' },
  );
  const i = rows.instances;
  const scope = fork();
  scopeBind(i.create, { scope })([{ id: 'a' }, { id: 'b' }]);
  const before = serialize(scope).jobs.instances.b;
  scopeBind(rows.edit, { scope })({ id: 'a' });
  expect(serialize(scope).jobs.instances.b).toBe(before);
  const fail = createStore(0).on(i.restoreFailed, n => n + 1);
  const broken = fork({
    values: { jobs: { ids: ['a', 'a'], instances: { a: before } } },
  });
  scopeBind(i.activate, { scope: broken })();
  expect(broken.getState(fail)).toBe(1);
  expect(broken.getState(i.$ids)).toEqual([]);
});

test('selection shares predicates and computed tracks missing links and edits', async () => {
  const scope = fork();
  const rows = model({ n: 1, link: '' });
  const i = rows.instances;
  await allSettled(i.create, {
    scope,
    params: [{ id: 'a', payload: { link: 'b' } }, { id: 'c' }],
  });
  let scans = 0;
  const selection = i.filter(row => {
    scans++;
    return row.n > 0;
  });
  const calls: string[] = [];
  const values = computed(rows, (row, id, get): number => {
    calls.push(id);
    return row.n + (row.link ? (get(row.link) as number) || 0 : 0);
  });
  for (const store of [
    selection.$count,
    selection.$ids,
    selection.$items,
    selection.$state,
    values,
  ])
    scope.getState<unknown>(store);
  calls.length = 0;
  scans = 0;
  await allSettled(i.update, { scope, params: { id: 'c', payload: { n: 2 } } });
  expect(scans).toBe(2);
  expect(calls).toEqual(['c']);
  await allSettled(i.create, { scope, params: { id: 'b' } });
  expect(scope.getState(values).a).toBe(2);
  await allSettled(i.update, {
    scope,
    params: { id: 'a', payload: { link: 'c' } },
  });
  expect(scope.getState(values).a).toBe(3);
  calls.length = 0;
  await allSettled(i.delete, { scope, params: 'b' });
  expect(calls).toEqual([]);
  await allSettled(i.delete, { scope, params: 'c' });
  expect(scope.getState(values).a).toBe(1);
});
test.each(['global', 'scoped'])(
  'a selector from a %s instance cannot address another fork',
  mode => {
    const rows = model({ n: 1 }).instances;
    let selector!: ReturnType<typeof make>;
    function make() {
      return createStore('x');
    }
    const owners = model(() => {
      selector = make();
      return { selector };
    }).instances;
    const owner = mode === 'global' ? undefined : fork();
    if (owner) scopeBind(owners.create, { scope: owner })({ id: 'owner' });
    else owners.create({ id: 'owner' });
    const foreign = fork();
    scopeBind(rows.create, { scope: foreign })({ id: 'x' });
    const row = rows.at(selector).instance;
    scopeBind(row.delete, { scope: foreign })();
    expect(foreign.getState(rows.$ids)).toEqual(['x']);
    expect(foreign.getState(row.$id)).toBeNull();
    expect(foreign.getState(row.$state)).toBeNull();
    if (owner) scopeBind(owners.delete, { scope: owner })('owner');
    else owners.delete('owner');
  },
);
test('a late selection inherits the scope of its source before executing predicates', () => {
  const rows = model({ n: 1 }).instances;
  const make = () => createStore(1);
  let $n!: ReturnType<typeof make>;
  const readers = model(() => {
    $n = make();
    return { n: $n };
  }).instances;
  const a = fork(),
    b = fork();
  scopeBind(readers.create, { scope: a })({ id: 'r' });
  for (const scope of [a, b]) scopeBind(rows.create, { scope })({ id: 'x' });
  let calls = 0;
  const selection = rows.filter({ n: $n }, (row, { n }) => {
    calls++;
    return row.n === n;
  });
  expect(a.getState(selection.$ids)).toEqual(['x']);
  calls = 0;
  expect(b.getState(selection.$ids)).toEqual([]);
  scopeBind(rows.update, { scope: b })({ id: 'x', payload: { n: 2 } });
  expect(calls).toBe(0);
});

test('a private binding has no visible id outside the lifetime scope', () => {
  const make = () => model({ n: 0 }).instances;
  let rows!: ReturnType<typeof make>;
  const parents = model(() => {
    rows = make();
    return {};
  }).instances;
  const owner = fork();
  scopeBind(parents.create, { scope: owner })({ id: 'o' });
  const row = rows.at('x').instance;
  expect(owner.getState(row.$id)).toBe('x');
  expect(fork().getState(row.$id)).toBeNull();
});
test('a foreign restore reports the attempt without replacing private rows', () => {
  const make = () => model({ n: 1 }).instances;
  let rows!: ReturnType<typeof make>;
  const parents = model(() => {
    rows = make();
    return {};
  }).instances;
  const owner = fork(),
    other = fork();
  scopeBind(parents.create, { scope: owner })({ id: 'o' });
  const $attempts = createStore(0).on(rows.restore, n => n + 1);
  scopeBind(rows.restore, { scope: other })({
    ids: ['x'],
    instances: { x: { n: 2 } },
    lastId: 0,
  });
  expect(other.getState($attempts)).toBe(1);
  expect(other.getState(rows.$ids)).toEqual([]);
  expect(owner.getState(rows.$ids)).toEqual([]);
});

test('a shared relation cannot override a live local rule in another fork', () => {
  const P = model({ n: 1 }),
    Q = model({ n: 1 }),
    C = model({ owner: '' });
  const parents = model(() => {
    child({ parent: P, children: C, field: 'owner' });
    return {};
  }).instances;
  const scope = fork();
  scopeBind(parents.create, { scope })({ id: 'r' });
  const declare = () => child({ parent: Q, children: C, field: 'owner' });
  expect(declare).toThrow(/Conflicting relation/);
  scopeBind(parents.delete, { scope })('r');
  expect(declare).not.toThrow();
});

test('derived selectors cannot expose another scope through bindings or filters', () => {
  const rows = model({ n: 1 }).instances;
  let local!: ReturnType<typeof createStore<string>>;
  const owners = model(() => {
    local = createStore('x');
    return { local };
  }).instances;
  const a = fork(),
    b = fork();
  scopeBind(owners.create, { scope: a })({ id: 'r' });
  for (const scope of [a, b]) scopeBind(rows.create, { scope })({ id: 'x' });
  const id = local.map(x => x);
  const binding = rows.at(id).instance;
  let calls = 0;
  const selection = rows.filter(id, () => {
    calls++;
    return true;
  });
  expect(a.getState(binding.$id)).toBe('x');
  expect(a.getState(selection.$ids)).toEqual(['x']);
  calls = 0;
  expect(b.getState(binding.$id)).toBeNull();
  expect(b.getState(binding.$state)).toBeNull();
  expect(b.getState(selection.$ids)).toEqual([]);
  expect(calls).toBe(0);
});

test('computed with a local input runs only while its owner is active in this scope', () => {
  const rows = model({ n: 1 });
  let local!: ReturnType<typeof createStore<number>>;
  const owners = model(() => {
    local = createStore(7);
    return { local };
  }).instances;
  const a = fork(),
    b = fork();
  scopeBind(owners.create, { scope: a })({ id: 'r' });
  for (const scope of [a, b])
    scopeBind(rows.instances.create, { scope })({ id: 'x' });
  let calls = 0;
  const values = computed(rows, local, (r, n) => {
    calls++;
    return r.n + n;
  });
  expect(a.getState(values)).toEqual({ x: 8 });
  calls = 0;
  expect(b.getState(values)).toEqual({});
  scopeBind(owners.delete, { scope: a })('r');
  for (const scope of [a, b])
    scopeBind(rows.instances.update, { scope })({ id: 'x', payload: { n: 2 } });
  expect(calls).toBe(0);
});

test('computed preserves a shallowly equal value after a row edit', async () => {
  const rows = model({ n: 1, label: '' });
  const scope = fork({
    values: [rows.instances.seed({ x: { n: 1, label: 'first' } })],
  });
  const values = computed(rows, r => ({ n: r.n }));
  const first = scope.getState(values).x;
  await allSettled(rows.instances.update, {
    scope,
    params: { id: 'x', payload: { label: 'second' } },
  });
  expect(scope.getState(values).x).toBe(first);
});

test('exhausting generated ids rejects the whole batch and keeps the snapshot portable', async () => {
  const snapshot = {
    ids: [],
    instances: {},
    lastId: Number.MAX_SAFE_INTEGER - 1,
  };
  const rows = model({ n: 1 }, {}, { name: 'limit' }).instances;
  const scope = fork({ values: { limit: snapshot } });
  const result = await allSettled(rows.addFx, { scope, params: [{}, {}] });
  expect(result.status).toBe('fail');
  expect(scope.getState(rows.$snapshot)).toEqual(snapshot);
  const restored = fork({
    values: JSON.parse(JSON.stringify(serialize(scope))),
  });
  expect(restored.getState(rows.$snapshot)).toEqual(snapshot);
});

test('binding to an already cleared selector rejects the containing instance', async () => {
  const id = createStore('x');
  const rows = model({ n: 1 });
  clearNode(id);
  const owners = model(() => {
    const fire = createEvent();
    sample({ clock: fire, target: rows.instances.at(id).instance.delete });
    return { fire };
  }).instances;
  const failures = createStore(0).on(owners.createFailed, n => n + 1);
  const scope = fork();
  await allSettled(owners.create, { scope, params: { id: 'r' } });
  expect(scope.getState(owners.$ids)).toEqual([]);
  expect(scope.getState(failures)).toBe(1);
});

test('extensions and unions require upstream owners even for a shared destination', async () => {
  const base = model({ n: 1 });
  const first = () => base.api({ increment: s => ({ n: s.n + 1 }) });
  const make = () => model({ n: 1 });
  let prior!: ReturnType<typeof first>, local!: ReturnType<typeof make>;
  const source = model(() => {
    prior = first();
    local = make();
    return {};
  }).instances;
  const extend = () => prior.api({ more: s => ({ n: s.n + 2 }) });
  const combineRows = () => union({ base, local });
  let next!: ReturnType<typeof extend>, group!: ReturnType<typeof combineRows>;
  const consumer = model(() => {
    next = extend();
    group = combineRows();
    return {};
  }).instances;
  const scope = fork({ values: [base.instances.seed({ x: { n: 1 } })] });
  for (const rows of [source, consumer])
    await allSettled(rows.create, { scope, params: { id: 'r' } });
  await allSettled(next.more, { scope, params: { id: 'x' } });
  expect(scope.getState(base.instances.$state).x?.n).toBe(3);
  await allSettled(source.delete, { scope, params: 'r' });
  await allSettled(next.more, { scope, params: { id: 'x' } });
  expect(scope.getState(base.instances.$state).x?.n).toBe(3);
  await allSettled(group.instances.delete, {
    scope,
    params: { kind: 'base', id: 'x' },
  });
  expect(scope.getState(base.instances.$ids)).toEqual(['x']);
});
