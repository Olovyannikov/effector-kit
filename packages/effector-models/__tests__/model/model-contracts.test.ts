import {
  allSettled,
  clearNode,
  combine,
  createEvent,
  createStore,
  createWatch,
  fork,
  sample,
  scopeBind,
  serialize,
} from 'effector';
import { inspect } from 'effector/inspect';
import { expect, test } from 'vitest';
import { model, computed, child, ref, normalize, union } from '../../lib';
import { commandFixture, extensionFixture } from '../extension-fixture';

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

test.each(['update', '$ids'] as const)(
  'exporting a cleared selection %s rejects the containing instance',
  async key => {
    const rows = model({ n: 1 }).instances;
    const owners = model(() => {
      const field = rows.filter(() => true)[key];
      clearNode(field);
      return { field };
    }).instances;
    const $failures = createStore(0).on(owners.createFailed, n => n + 1);
    const scope = fork();
    await allSettled(owners.create, { scope, params: { id: 's' } });
    expect(scope.getState($failures)).toBe(1);
    expect(scope.getState(owners.$ids)).toEqual([]);
  },
);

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

test('a normalizer retains the extension owner before mapping or writing', async () => {
  const fixture = extensionFixture();
  const { base, source } = fixture;
  const a = fork(),
    b = fork();
  await allSettled(source.create, { scope: a, params: { id: 'r' } });
  let calls = 0;
  const doc = normalize(fixture.prior, {
    id: (item: { id: string }) => {
      calls++;
      return item.id;
    },
  });
  await allSettled(doc.upsert, { scope: a, params: { id: 'valid' } });
  await allSettled(doc.upsert, { scope: b, params: { id: 'foreign' } });
  await allSettled(source.delete, { scope: a, params: 'r' });
  await allSettled(doc.upsert, { scope: a, params: { id: 'stale' } });
  expect(calls).toBe(1);
  expect(a.getState(base.instances.$ids)).toEqual(['valid']);
  expect(b.getState(base.instances.$ids)).toEqual([]);
});

test('a union declared through a local extension keeps its projection private', async () => {
  const fixture = extensionFixture();
  const { base, source } = fixture;
  const a = fork(),
    b = fork();
  await allSettled(source.create, { scope: a, params: { id: 'r' } });
  const group = union({ base, prior: fixture.prior });
  for (const scope of [a, b])
    await allSettled(base.instances.create, { scope, params: { id: 'x' } });
  expect(a.getState(group.instances.$state).base.x).toEqual({ n: 1 });
  expect(b.getState(group.instances.$state)).toEqual({ base: {}, prior: {} });
  await allSettled(source.delete, { scope: a, params: 'r' });
  await allSettled(base.instances.update, {
    scope: b,
    params: { id: 'x', payload: { n: 2 } },
  });
  expect(b.getState(base.instances.$state).x?.n).toBe(2);
});

test('a late reference inherits the union lifetime for reads, rename and deletion', async () => {
  const base = model({ n: 1 });
  const from = model({ link: null as { kind: 'base'; id: string } | null });
  const group = () => union({ base });
  let local!: ReturnType<typeof group>;
  const source = model(() => {
    local = group();
    return {};
  }).instances;
  const a = fork(),
    b = fork();
  await allSettled(source.create, { scope: a, params: { id: 'r' } });
  const relation = ref({ from, field: 'link', to: local });
  const link = { kind: 'base' as const, id: 'x' };
  for (const scope of [a, b]) {
    await allSettled(base.instances.create, { scope, params: { id: 'x' } });
    await allSettled(from.instances.create, {
      scope,
      params: { id: 'z', payload: { link } },
    });
  }
  expect(a.getState(relation.$idsByTarget)).toEqual({ base: { x: ['z'] } });
  expect(b.getState(relation.$idsByTarget)).toEqual({ base: {} });
  for (const scope of [a, b])
    await allSettled(base.instances.rename, {
      scope,
      params: { from: 'x', to: 'y' },
    });
  expect(a.getState(from.instances.$state).z?.link?.id).toBe('y');
  expect(b.getState(from.instances.$state).z?.link).toEqual(link);
  await allSettled(source.delete, { scope: a, params: 'r' });
  await allSettled(base.instances.delete, { scope: a, params: 'y' });
  expect(a.getState(from.instances.$state).z?.link?.id).toBe('y');
});

test('a selector or computation cannot combine inputs from disjoint scopes', async () => {
  const base = model({ n: 1 });
  const inputs: Record<string, ReturnType<typeof createStore<string>>> = {};
  const source = model(({ id }) => {
    const $key = createStore('x');
    inputs[id] = $key;
    return { key: $key };
  }).instances;
  const a = fork(),
    b = fork();
  for (const [scope, id] of [
    [a, 'a'],
    [b, 'b'],
  ] as const) {
    await allSettled(source.create, { scope, params: { id } });
    await allSettled(base.instances.create, { scope, params: { id: 'x' } });
  }
  let calls = 0;
  const filtered = base.instances.filter(inputs, (_, s) => {
    calls++;
    return s.a === s.b;
  });
  const $values = computed(base, inputs, (_, s) => {
    calls++;
    return s.a === s.b;
  });
  const row = base.instances.at(combine(inputs, s => s.a!)).instance;
  for (const scope of [a, b]) {
    expect(scope.getState(filtered.$ids)).toEqual([]);
    expect(scope.getState($values)).toEqual({});
    expect(scope.getState(row.$id)).toBeNull();
    expect(scope.getState(row.$state)).toBeNull();
    await allSettled(base.instances.update, {
      scope,
      params: { id: 'x', payload: { n: 2 } },
    });
    await allSettled(row.delete, { scope });
    expect(scope.getState(base.instances.$ids)).toEqual(['x']);
  }
  expect(calls).toBe(0);
});

test('a live reader stops exposing shared rows when an upstream extension closes', async () => {
  const fixture = extensionFixture();
  const { base, source, reader } = fixture;
  const scope = fork({ values: [base.instances.seed({ x: { n: 2 } })] });
  for (const rows of [source, reader])
    await allSettled(rows.create, { scope, params: { id: 'r' } });
  const { group } = fixture;
  const $count = group.instances.$state.map(
    state => Object.keys(state.base).length,
  );
  expect(scope.getState($count)).toBe(1);
  expect(scope.getState(group.instances.$state).prior.x).toEqual({ n: 2 });
  await allSettled(source.delete, { scope, params: 'r' });
  expect(scope.getState($count)).toBe(0);
  expect(scope.getState(group.instances.$state)).toEqual({
    base: {},
    prior: {},
  });
  await allSettled(base.instances.create, { scope, params: { id: 'y' } });
  expect(scope.getState(group.instances.$state)).toEqual({
    base: {},
    prior: {},
  });
});

test('a sparse id list never replaces live data or hydrates an inconsistent row', async () => {
  const rows = model({ n: 1 }, {}, { name: 'sparse' }).instances;
  const scope = fork({ values: [rows.seed({ x: { n: 2 } })] });
  const ids: string[] = [];
  ids.length = 1;
  const bad = { ids, instances: { a: { n: 7 } } };
  await allSettled(rows.restore, { scope, params: bad });
  expect(scope.getState(rows.$ids)).toEqual(['x']);
  expect(scope.getState(rows.$state)).toEqual({ x: { n: 2 } });
  const client = fork({ values: { sparse: bad } });
  expect(() => client.getState(rows.$state)).toThrow(/snapshot/);
});

test('a nested delete reports invalid saved data without activating or rewriting the tree', async () => {
  let calls = 0;
  const root = model(
    () => {
      calls++;
      return { Kids: model(() => ({})) };
    },
    { name: 'broken' },
  );
  const kids = root.instances.at('x').instance.models.Kids.instances;
  const values = {
    broken: {
      ids: ['x'],
      instances: {
        x: {
          state: {},
          private: {},
          children: { Kids: { ids: null, instances: {} } },
        },
      },
    },
  };
  const $failures = createStore<string[]>([]).on(
    root.instances.restoreFailed,
    (ids, { id }) => [...ids, id],
  );
  const scope = fork({ values });
  await allSettled(kids.delete, { scope, params: 'y' });
  expect(scope.getState($failures)).toEqual(['x']);
  expect(calls).toBe(0);
  expect(serialize(scope)).toEqual(values);
  await allSettled(root.instances.activate, { scope });
  expect(scope.getState($failures)).toEqual(['x', 'x']);
});

test('normalization reads nested lists once when copying a document', async () => {
  const lists = model({ name: '' }),
    items = model({ owner: '' });
  const relation = child({ parent: lists, children: items, field: 'owner' });
  const plan = normalize(lists, { nested: { items: relation } });
  const scope = fork();
  let reads = 0;
  const row = {
    id: 'a',
    name: 'A',
    ['__proto__']: 'own value',
    get items() {
      reads++;
      return [{ id: 'b' }];
    },
  };
  await allSettled(plan.set, { scope, params: [row] });
  expect(reads).toBe(1);
  expect(scope.getState(lists.instances.$state)).toEqual({
    a: { name: 'A', ['__proto__']: 'own value' },
  });
  expect(scope.getState(items.instances.$state)).toEqual({ b: { owner: 'a' } });
});

test('a binding created by a reader cannot adopt a selector from another scope', async () => {
  const rows = model({ n: 1 }).instances;
  let $key!: ReturnType<typeof createStore<string>>;
  const owners = model(() => {
    $key = createStore('x');
    return { key: $key };
  }).instances;
  const bind = () => rows.at($key).instance;
  let local!: ReturnType<typeof bind>;
  const readers = model(() => {
    local = bind();
    return {};
  }).instances;
  const a = fork(),
    b = fork();
  await allSettled(owners.create, { scope: a, params: { id: 'r' } });
  await allSettled(rows.create, { scope: b, params: { id: 'x' } });
  await allSettled(readers.create, { scope: b, params: { id: 'viewer' } });
  expect(b.getState(local.$id)).toBeNull();
  expect(b.getState(local.$state)).toBeNull();
});

test('a self reference loses its rewrite rule when the union owner closes', async () => {
  type Link = { kind: 'base'; id: string };
  const base = model({ link: null as Link | null });
  const make = () => union({ base });
  let group!: ReturnType<typeof make>;
  const source = model(() => {
    group = make();
    return {};
  }).instances;
  const reader = model(() => {
    ref({ from: base, field: 'link', to: group });
    return {};
  }).instances;
  const link = { kind: 'base' as const, id: 'x' };
  const scope = fork({
    values: [base.instances.seed({ x: { link: null }, z: { link } })],
  });
  for (const rows of [source, reader])
    await allSettled(rows.create, { scope, params: { id: 'r' } });
  await allSettled(source.delete, { scope, params: 'r' });
  await allSettled(base.instances.delete, { scope, params: 'x' });
  expect(scope.getState(base.instances.$state).z?.link).toEqual(link);
});

test('a late computation on an extension only evaluates in its owning scope', async () => {
  const fixture = extensionFixture();
  const { base, source } = fixture;
  const a = fork(),
    b = fork();
  await allSettled(source.create, { scope: a, params: { id: 'r' } });
  for (const scope of [a, b])
    await allSettled(base.instances.create, { scope, params: { id: 'x' } });
  const $values = computed(fixture.prior, row => row.n);
  expect(a.getState($values)).toEqual({ x: 1 });
  expect(b.getState($values)).toEqual({});
});

test('a global binding cannot expose a fallback id from a fork-owned selection', async () => {
  const rows = model({ n: 1 }).instances;
  const select = () => rows.filter(() => true).$ids;
  let $ids!: ReturnType<typeof select>;
  const owners = model(() => {
    $ids = select();
    return {};
  }).instances;
  const scope = fork();
  await allSettled(owners.create, { scope, params: { id: 's' } });
  rows.create({ id: 'x' });
  const readers = model(() => {
    const row = rows.at($ids.map(ids => ids[0] ?? 'x')).instance;
    return { address: row.$id, row: row.$state };
  }).instances;
  readers.create({ id: 'r' });
  const empty = { address: null, row: null };
  expect(readers.$state.getState().r).toEqual(empty);
  await allSettled(owners.delete, { scope, params: 's' });
  expect(readers.$state.getState().r).toEqual(empty);
  readers.delete('r');
});

test.each(['foreign', 'deleted'])(
  'local updates cannot reactivate a projection with a %s input',
  async reason => {
    const base = model({ n: 1 });
    const a = fork(),
      b = reason === 'foreign' ? fork() : a;
    let $key!: ReturnType<typeof createStore<string>>;
    const source = model(() => {
      $key = createStore('x');
      return { key: $key };
    }).instances;
    let calls = 0;
    const make = ($local: ReturnType<typeof createStore<number>>) => {
      const inputs = { key: $key, local: $local };
      return {
        filtered: base.instances.filter(inputs, () => {
          calls++;
          return true;
        }),
        $values: computed(base, inputs, row => {
          calls++;
          return row.n;
        }),
      };
    };
    let projections!: ReturnType<typeof make>;
    const reader = model(() => {
      const fire = createEvent();
      const $local = createStore(0).on(fire, n => n + 1);
      projections = make($local);
      return { fire, local: $local };
    });
    await allSettled(source.create, { scope: a, params: { id: 'a' } });
    await allSettled(reader.instances.create, {
      scope: b,
      params: { id: 'b' },
    });
    await allSettled(base.instances.create, { scope: b, params: { id: 'x' } });
    const { filtered, $values } = projections;
    if (reason === 'deleted') {
      expect(b.getState(filtered.$ids)).toEqual(['x']);
      expect(b.getState($values)).toEqual({ x: 1 });
      await allSettled(source.delete, { scope: a, params: 'a' });
    }
    expect(b.getState(filtered.$ids)).toEqual([]);
    expect(b.getState($values)).toEqual({});
    calls = 0;
    await allSettled(reader.fire, { scope: b, params: { id: 'b' } });
    expect(b.getState(reader.instances.$state).b?.local).toBe(1);
    expect(b.getState(filtered.$ids)).toEqual([]);
    expect(b.getState($values)).toEqual({});
    expect(calls).toBe(0);
  },
);

test.each(['one', 'two'])(
  'a combined address clears the bound row when owner %s is deleted',
  async id => {
    const rows = model({ n: 1 }).instances;
    const keys: Record<string, ReturnType<typeof createStore<string>>> = {};
    const owners = model(({ id }) => {
      const $key = createStore('x');
      keys[id] = $key;
      return { key: $key };
    }).instances;
    const scope = fork({ values: [rows.seed({ x: { n: 1 } })] });
    for (const id of ['one', 'two'])
      await allSettled(owners.create, { scope, params: { id } });
    const $id = combine(keys, s => (s.one === s.two ? s.one! : null));
    const binding = rows.at($id).instance;
    expect(scope.getState(binding.$id)).toBe('x');
    expect(scope.getState(binding.$state)).toEqual({ n: 1 });
    await allSettled(owners.delete, { scope, params: id });
    expect(scope.getState(binding.$id)).toBeNull();
    expect(scope.getState(binding.$state)).toBeNull();
    await allSettled(rows.update, {
      scope,
      params: { id: 'x', payload: { n: 2 } },
    });
    expect(scope.getState(binding.$state)).toBeNull();
  },
);

test('a nested delete rejects the entire batch if a requested saved row is malformed', async () => {
  let calls = 0;
  const root = model(
    () => {
      calls++;
      return { Kids: model(() => ({ n: createStore(0) })) };
    },
    { name: 'brokenBatch' },
  );
  const kids = root.instances.at('x').instance.models.Kids.instances;
  const values = {
    brokenBatch: {
      ids: ['x'],
      instances: {
        x: {
          state: {},
          private: {},
          children: {
            Kids: {
              ids: ['y', 'z'],
              instances: { y: null, z: { state: { n: 2 } } },
            },
          },
        },
      },
    },
  };
  const $failures = createStore<unknown[]>([]).on(
    root.instances.restoreFailed,
    (all, failure) => [...all, failure],
  );
  const scope = fork({ values });
  await allSettled(kids.delete, { scope, params: ['z', 'y'] });
  expect(scope.getState($failures)).toEqual([
    {
      id: 'x',
      path: [{ model: 'Kids', id: 'y' }],
      error: expect.any(TypeError),
    },
  ]);
  expect(calls).toBe(0);
  expect(serialize(scope)).toEqual(values);
});

test('late projections publish empty values when their only owner closes', async () => {
  const fixture = extensionFixture();
  const { base, source } = fixture;
  const scope = fork({ values: [base.instances.seed({ x: { n: 1 } })] });
  await allSettled(source.create, { scope, params: { id: 's' } });
  const group = union({ base, prior: fixture.prior });
  const $values = computed(fixture.prior, row => row.n);
  const $count = group.instances.$state.map(
    state => Object.keys(state.base).length,
  );
  expect(scope.getState($count)).toBe(1);
  expect(scope.getState($values)).toEqual({ x: 1 });
  await allSettled(source.delete, { scope, params: 's' });
  expect(scope.getState($count)).toBe(0);
  expect(scope.getState(group.instances.$state)).toEqual({
    base: {},
    prior: {},
  });
  expect(scope.getState($values)).toEqual({});
});

test('an extension selection only reads and writes in its owner scope', async () => {
  const fixture = extensionFixture();
  const { base, source } = fixture;
  const seed = base.instances.seed({ x: { n: 2 }, y: { n: 1 } });
  const a = fork({ values: [seed] }),
    b = fork({ values: [seed] });
  await allSettled(source.create, { scope: a, params: { id: 's' } });
  let calls = 0;
  const filtered = fixture.prior.instances.filter(() => {
    calls++;
    return true;
  });
  const sorted = fixture.prior.instances.sortBy((a, b) => a.n - b.n);
  expect(a.getState(filtered.$ids)).toEqual(['x', 'y']);
  expect(a.getState(sorted.$ids)).toEqual(['y', 'x']);
  calls = 0;
  expect(b.getState(filtered.$ids)).toEqual([]);
  expect(b.getState(sorted.$ids)).toEqual([]);
  await allSettled(filtered.delete, { scope: b });
  expect(calls).toBe(0);
  expect(b.getState(base.instances.$ids)).toEqual(['x', 'y']);
  await allSettled(sorted.delete, { scope: a });
  expect(a.getState(base.instances.$ids)).toEqual([]);
});

test('a late selection on an extension stops following rows after disposal', async () => {
  const fixture = extensionFixture();
  const { base, source } = fixture;
  const scope = fork({ values: [base.instances.seed({ x: { n: 1 } })] });
  await allSettled(source.create, { scope, params: { id: 's' } });
  const filtered = fixture.prior.instances.filter(() => true);
  expect(scope.getState(filtered.$state)).toEqual({ x: { n: 1 } });
  const $count = filtered.$ids.map(ids => ids.length);
  expect(scope.getState($count)).toBe(1);
  await allSettled(source.delete, { scope, params: 's' });
  expect(scope.getState($count)).toBe(0);
  expect(scope.getState(filtered.$ids)).toEqual([]);
  expect(scope.getState(filtered.$items)).toEqual([]);
  expect(scope.getState(filtered.$state)).toEqual({});
  await allSettled(filtered.delete, { scope });
  expect(scope.getState(base.instances.$ids)).toEqual(['x']);
});

test('extension bindings require the owner for reads and instance commands', async () => {
  const fixture = extensionFixture();
  const { base, source } = fixture;
  const seed = base.instances.seed({ x: { n: 2 } });
  const a = fork({ values: [seed] }),
    b = fork({ values: [seed] });
  await allSettled(source.create, { scope: a, params: { id: 's' } });
  const row = fixture.prior.instances.at('x').instance;
  expect(a.getState(row.$state)).toEqual({ n: 2 });
  expect(b.getState(row.$id)).toBeNull();
  expect(b.getState(row.$state)).toBeNull();
  await allSettled(row.delete, { scope: b });
  expect(b.getState(base.instances.$ids)).toEqual(['x']);
  await allSettled(source.delete, { scope: a, params: 's' });
  expect(a.getState(row.$state)).toBeNull();
  await allSettled(row.delete, { scope: a });
  expect(a.getState(base.instances.$ids)).toEqual(['x']);
});

test('a selector binding on an extension only reports lifecycle events in its owner scope', async () => {
  const fixture = extensionFixture();
  const { base, source } = fixture;
  const a = fork(),
    b = fork();
  await allSettled(source.create, { scope: a, params: { id: 's' } });
  const pick = createEvent<string>();
  const $id = createStore('x').on(pick, (_, id) => id);
  const row = fixture.prior.instances.at($id).instance;
  const $events = createStore<string[]>([])
    .on(row.created, events => [...events, 'created'])
    .on(row.deleted, events => [...events, 'deleted']);
  for (const scope of [a, b]) {
    await allSettled(pick, { scope, params: 'y' });
    await allSettled(base.instances.create, { scope, params: { id: 'y' } });
    expect(scope.getState(row.$id)).toBe(scope === a ? 'y' : null);
    await allSettled(base.instances.delete, { scope, params: 'y' });
    expect(scope.getState($events)).toEqual(
      scope === a ? ['created', 'deleted'] : [],
    );
  }
  await allSettled(source.delete, { scope: a, params: 's' });
  await allSettled(base.instances.create, { scope: a, params: { id: 'y' } });
  expect(a.getState($events)).toEqual(['created', 'deleted']);
});

test('a selection first read by another instance publishes empty rows on disposal', async () => {
  const fixture = extensionFixture();
  const { base, source } = fixture;
  const scope = fork({ values: [base.instances.seed({ x: { n: 1 } })] });
  await allSettled(source.create, { scope, params: { id: 's' } });
  const selected = fixture.prior.instances.filter(() => true);
  const readers = model(() => {
    const $rows = selected.$state;
    return { count: $rows.map(rows => Object.keys(rows).length) };
  }).instances;
  await allSettled(readers.create, { scope, params: { id: 'r' } });
  expect(scope.getState(readers.$state).r?.count).toBe(1);
  await allSettled(source.delete, { scope, params: 's' });
  expect(scope.getState(readers.$state).r?.count).toBe(0);
  expect(scope.getState(selected.$ids)).toEqual([]);
  expect(scope.getState(selected.$state)).toEqual({});
});

test('the first reader can close before the selection owner', async () => {
  const fixture = extensionFixture();
  const { base, source } = fixture;
  const scope = fork({ values: [base.instances.seed({ x: { n: 1 } })] });
  await allSettled(source.create, { scope, params: { id: 's' } });
  const selected = fixture.prior.instances.sortBy((a, b) => a.n - b.n);
  const readers = model(() => ({
    count: selected.$count.map(n => n),
  })).instances;
  await allSettled(readers.create, { scope, params: { id: 'r' } });
  expect(scope.getState(readers.$state).r?.count).toBe(1);
  await allSettled(readers.delete, { scope, params: 'r' });
  await allSettled(base.instances.create, { scope, params: { id: 'y' } });
  expect(scope.getState(selected.$count)).toBe(2);
  await allSettled(source.delete, { scope, params: 's' });
  expect(scope.getState(selected.$count)).toBe(0);
});

test('a selection keeps reporting command attempts after its extension closes', async () => {
  const fixture = extensionFixture();
  const { base, source } = fixture;
  const scope = fork({ values: [base.instances.seed({ x: { n: 1 } })] });
  await allSettled(source.create, { scope, params: { id: 's' } });
  let calls = 0;
  const selection = fixture.prior.instances.filter(() => {
    calls++;
    return true;
  });
  const $attempts = createStore<string[]>([])
    .on(selection.update, log => [...log, 'update'])
    .on(selection.delete, log => [...log, 'delete']);
  await allSettled(source.delete, { scope, params: 's' });
  await allSettled(selection.update, { scope, params: { n: 2 } });
  await allSettled(selection.delete, { scope });
  expect(scope.getState($attempts)).toEqual(['update', 'delete']);
  expect(scope.getState(base.instances.$state)).toEqual({ x: { n: 1 } });
  expect(calls).toBe(0);
});

test('a bound custom command checks its declaring owner before reading the selector', async () => {
  const fixture = commandFixture(1);
  const { base, source } = fixture;
  const seed = base.instances.seed({ x: { n: 1 } });
  const a = fork({ values: [seed] }),
    b = fork({ values: [seed] });
  await allSettled(source.create, { scope: a, params: { id: 's' } });
  let calls = 0;
  const $id = createStore('x').map(id => {
    calls++;
    return id;
  });
  const row = fixture.extended.instances.at($id);
  const $attempts = createStore(0).on(row.extra, n => n + 1);
  calls = 0;
  await allSettled(row.extra, { scope: b });
  expect(calls).toBe(0);
  expect(b.getState($attempts)).toBe(1);
  await allSettled(source.delete, { scope: a, params: 's' });
  await allSettled(row.extra, { scope: a });
  expect(calls).toBe(0);
  expect(a.getState($attempts)).toBe(1);
  for (const scope of [a, b]) {
    await allSettled(row.inc, { scope });
    expect(scope.getState(base.instances.$state).x?.n).toBe(2);
  }
});

test('all four collection stores of an extension follow the shared model', async () => {
  const fixture = extensionFixture();
  const { base, source } = fixture;
  const a = fork({ values: [base.instances.seed({ x: { n: 1 } })] });
  const b = fork({ values: [base.instances.seed({ y: { n: 2 } })] });
  await allSettled(source.create, { scope: a, params: { id: 's' } });
  const rows = fixture.prior.instances;
  function check(scope: typeof a) {
    const ids = scope.getState(rows.$ids);
    const state = scope.getState(rows.$state);
    expect(scope.getState(rows.$items)).toEqual(ids.map(id => state[id]));
    expect(scope.getState(rows.$count)).toBe(ids.length);
  }
  check(b);
  await allSettled(source.delete, { scope: a, params: 's' });
  await allSettled(base.instances.create, { scope: a, params: { id: 'z' } });
  expect(a.getState(rows.$ids)).toEqual(['x', 'z']);
  check(a);
});

test('a selection created in a description can export its commands', async () => {
  const rows = model({ n: 1 }).instances;
  const reader = model(() => {
    const selected = rows.filter(() => true);
    return { edit: selected.update, remove: selected.delete };
  });
  const scope = fork({ values: [rows.seed({ x: { n: 1 } })] });
  await allSettled(reader.instances.create, { scope, params: { id: 's' } });
  expect(scope.getState(reader.instances.$ids)).toEqual(['s']);
  await allSettled(reader.edit, {
    scope,
    params: { id: 's', payload: { n: 2 } },
  });
  expect(scope.getState(rows.$state).x?.n).toBe(2);
  await allSettled(reader.remove, { scope, params: { id: 's' } });
  expect(scope.getState(rows.$ids)).toEqual([]);
});

test.each(['description', 'preparation'])(
  'rollback after failed %s cannot deliver selection cleanup to a writer',
  async phase => {
    const rows = model({ n: 1 }).instances;
    const readers = model(() => {
      const $ids = rows.filter(() => true).$ids;
      const $count = $ids.map(ids => ids.length);
      sample({
        clock: $ids,
        filter: ids => ids.length === 0,
        fn: () => 'x',
        target: rows.delete,
      });
      if (phase === 'description') throw Error('failed');
      return { count: $count, invalid: rows.$state };
    }).instances;
    const $failures = createStore(0).on(readers.createFailed, n => n + 1);
    const scope = fork();
    await allSettled(rows.create, { scope, params: { id: 'x' } });
    await allSettled(readers.create, { scope, params: { id: 's' } });
    expect(scope.getState($failures)).toBe(1);
    expect(scope.getState(readers.$ids)).toEqual([]);
    expect(scope.getState(rows.$ids)).toEqual(['x']);
  },
);

test.each(['description', 'schema'])(
  'a failed %s rolls back earlier selections in the batch silently',
  async failure => {
    const scope = fork();
    const rows = model({ n: 1 }).instances;
    await allSettled(rows.create, { scope, params: { id: 'x' } });
    const updates: string[][] = [];
    const readers = model(({ id }) => {
      if (id === 'b' && failure === 'description') throw Error('failed');
      const $ids = rows.filter(() => true).$ids;
      const $count = $ids.map(ids => ids.length);
      if (id === 'b') return { different: $count };
      createWatch({ unit: $ids.updates, scope, fn: ids => updates.push(ids) });
      return { count: $count };
    }).instances;
    const $failures = createStore(0).on(readers.createFailed, n => n + 1);
    await allSettled(readers.create, {
      scope,
      params: [{ id: 'a' }, { id: 'b' }],
    });
    expect(scope.getState($failures)).toBe(1);
    expect(scope.getState(readers.$ids)).toEqual([]);
    expect(updates).toEqual([]);
  },
);

test('a failed global description releases its public selection without publishing a change', () => {
  const rows = model({ n: 1 }).instances;
  rows.create({ id: 'x' });
  const select = () => rows.filter(() => true).$ids;
  let $ids!: ReturnType<typeof select>;
  const changed = createEvent();
  const $changes = createStore(0).on(changed, n => n + 1);
  const readers = model((): {} => {
    $ids = select();
    sample({ clock: $ids, target: changed });
    throw Error('failed');
  }).instances;
  readers.create({ id: 's' });
  expect($changes.getState()).toBe(0);
  expect($ids.getState()).toEqual([]);
});

test('only the declaring instance can export updates of its public projections', async () => {
  const base = model({ n: 1 });
  const rows = base.instances;
  const select = () => rows.filter(() => true).$ids;
  let $ids!: ReturnType<typeof select>;
  const readers = model(() => {
    $ids = select();
    return {
      changed: $ids.updates,
      row: rows.at('x').instance.$state.updates,
      values: computed(base, row => row.n).updates,
      group: union({ base }).instances.$state.updates,
    };
  });
  const $log = createStore<unknown[]>([])
    .on(readers.outputs.changed, (log, value) => [...log, value])
    .on(readers.outputs.row, (log, value) => [...log, value])
    .on(readers.outputs.values, (log, value) => [...log, value])
    .on(readers.outputs.group, (log, value) => [...log, value]);
  const other = model(() => ({ changed: $ids.updates })).instances;
  const scope = fork();
  await allSettled(readers.instances.create, { scope, params: { id: 's' } });
  expect(scope.getState(readers.instances.$ids)).toEqual(['s']);
  await allSettled(other.create, { scope, params: { id: 'other' } });
  expect(scope.getState(other.$ids)).toEqual([]);
  await allSettled(rows.create, { scope, params: { id: 'x' } });
  expect(scope.getState($log)).toHaveLength(4);
  expect(scope.getState($log)).toEqual(
    expect.arrayContaining([
      { id: 's', payload: ['x'] },
      { id: 's', payload: { n: 1 } },
      { id: 's', payload: { x: 1 } },
      { id: 's', payload: { base: { x: { n: 1 } } } },
    ]),
  );
});

test('activation recomputes a mapped selection using its restored criterion', async () => {
  const rows = model({ n: 1 }, {}, { name: 'rows' }).instances;
  const readers = model(
    () => {
      const change = createEvent<number>();
      const $n = createStore(0).on(change, (_, n) => n);
      const $ids = rows.filter($n, (row, n) => row.n === n).$ids;
      return { change, n: $n, ids: $ids, size: $ids.map(ids => ids.length) };
    },
    { name: 'readers' },
  );
  const scope = fork();
  await allSettled(rows.create, { scope, params: { id: 'x' } });
  await allSettled(readers.instances.create, { scope, params: { id: 's' } });
  await allSettled(readers.change, { scope, params: { id: 's', payload: 1 } });
  const expected = { n: 1, ids: ['x'], size: 1 };
  expect(scope.getState(readers.instances.$state).s).toEqual(expected);
  const restored = fork({
    values: JSON.parse(JSON.stringify(serialize(scope))),
  });
  await allSettled(readers.instances.activate, { scope: restored });
  expect(restored.getState(readers.instances.$state).s).toEqual(expected);
});

test.each(['object', 'functional'])(
  'a retained %s binding clears its address and row when its owner closes',
  async kind => {
    const objects = model({ n: 1 }).instances;
    const processes = model(() => ({ n: createStore(1) })).instances;
    const rows = kind === 'object' ? objects : processes;
    const bind = () => rows.at('x').instance;
    let row!: ReturnType<typeof bind>;
    const readers = model(() => {
      row = bind();
      return { current: row.$state };
    }).instances;
    const scope = fork();
    const config = { scope, params: { id: 'x' } };
    if (kind === 'object') await allSettled(objects.create, config);
    else await allSettled(processes.create, config);
    await allSettled(readers.create, { scope, params: { id: 's' } });
    const $view = combine({ id: row.$id, state: row.$state });
    const snapshot = sample({
      clock: row.$id.updates,
      source: row.$state,
      fn: (state, id) => ({ id, state }),
    });
    const $samples = createStore<unknown[]>([]).on(snapshot, (log, v) => [
      ...log,
      v,
    ]);
    const $views = createStore<unknown[]>([]).on($view.updates, (log, v) => [
      ...log,
      v,
    ]);
    expect(scope.getState($view)).toEqual({ id: 'x', state: { n: 1 } });
    await allSettled(readers.delete, { scope, params: 's' });
    expect(scope.getState($samples)).toEqual([{ id: null, state: null }]);
    expect(scope.getState($views)).toEqual([{ id: null, state: null }]);
    expect(scope.getState($view)).toEqual({ id: null, state: null });
    expect(scope.getState(row.$id)).toBeNull();
    expect(scope.getState(row.$state)).toBeNull();
  },
);

test('projections first read inside their owner clear for surviving readers', async () => {
  const base = model({ n: 1 });
  const make = () => {
    const ext = base.api({});
    const $selected = ext.instances.filter(() => true).$ids;
    const $values = computed(ext, row => row.n);
    const $row = ext.instances.at('x').instance.$state;
    return { $selected, $values, $row };
  };
  let stores!: ReturnType<typeof make>;
  const source = model(() => {
    stores = make();
    return { ids: stores.$selected, values: stores.$values, row: stores.$row };
  }).instances;
  const scope = fork({ values: [base.instances.seed({ x: { n: 1 } })] });
  await allSettled(source.create, { scope, params: { id: 's' } });
  const { $selected, $values, $row } = stores;
  const $summary = combine({ ids: $selected, values: $values, row: $row });
  expect(scope.getState(source.$state).s).toEqual({
    ids: ['x'],
    values: { x: 1 },
    row: { n: 1 },
  });
  expect(scope.getState($summary)).toEqual(scope.getState(source.$state).s);
  await allSettled(source.delete, { scope, params: 's' });
  expect(scope.getState($summary)).toEqual({ ids: [], values: {}, row: null });
  expect(scope.getState($selected)).toEqual([]);
  expect(scope.getState($values)).toEqual({});
  expect(scope.getState($row)).toBeNull();
});

test('a selection declared by its owner keeps public attempts after disposal', async () => {
  const base = model({ n: 1 });
  const select = () => base.api({}).instances.filter(() => true);
  let selected!: ReturnType<typeof select>;
  const source = model(() => {
    selected = select();
    return { edit: selected.update, remove: selected.delete };
  });
  const scope = fork({ values: [base.instances.seed({ x: { n: 1 } })] });
  await allSettled(source.instances.create, { scope, params: { id: 's' } });
  const $attempts = createStore<string[]>([])
    .on(selected.update, log => [...log, 'update'])
    .on(selected.delete, log => [...log, 'delete']);
  await allSettled(source.edit, {
    scope,
    params: { id: 's', payload: { n: 2 } },
  });
  expect(scope.getState(base.instances.$state).x?.n).toBe(2);
  await allSettled(source.instances.delete, { scope, params: 's' });
  await allSettled(selected.update, { scope, params: { n: 3 } });
  await allSettled(selected.delete, { scope });
  expect(scope.getState($attempts)).toEqual(['update', 'update', 'delete']);
  expect(scope.getState(base.instances.$state)).toEqual({ x: { n: 2 } });
});
