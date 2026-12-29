import {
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

test('outputs are read only before creation and nested commands retain their names', () => {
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
  const calls: string[] = [];
  out.watch(x => calls.push(x));
  const tasks = row.instance.models.Tasks;
  const map = tasks.map;
  rows.instances.create({ id: 'r' });
  row.edit('ok');
  expect(row.outputs.edited).toBe(out);
  expect(tasks.map).toBe(map);
  expect(calls).toEqual(['ok']);
});

test('reset needs an address and resetAll resets the whole model', () => {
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
  data.create({ id: 'a', payload: { n: 2 } });
  proc.instances.create({ id: 'a' });
  proc.edit({ id: ['a', 'a'] });
  proc.edit([{ id: 'a' }, { id: 'a' }]);
  Reflect.apply(data.reset, null, []);
  Reflect.apply(proc.instances.reset, null, []);
  expect(data.$state.getState().a?.n).toBe(2);
  expect(proc.instances.$state.getState().a?.n).toBe(3);
  data.resetAll();
  proc.instances.resetAll();
  expect(data.$state.getState().a?.n).toBe(0);
  expect(proc.instances.$state.getState().a?.n).toBe(0);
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
test('a document verifies relation ownership and reconciles only supplied lists', () => {
  const parent = model({ label: '' }),
    other = model({ label: '' });
  const items = model({ owner: null as string | null, n: 0 });
  const link = child({ parent, children: items, field: 'owner' });
  expect(() => ref({ from: items, field: 'owner', to: parent })).toThrow(
    /owner/,
  );
  expect(() => normalize(other, { nested: { items: link } })).toThrow(/parent/);
  const doc = normalize(parent.api({}), { nested: { items: link } });
  const errors: unknown[] = [];
  doc.failed.watch(({ error }) => errors.push(error));
  doc.set([
    { id: 'a', items: [{ id: 'x', n: 7 }, { id: 'y' }] },
    { id: 'b', items: [{ id: 'z' }] },
  ]);
  const start = parent.instances.$state.getState();
  doc.upsert([
    { id: 'a', label: 'bad', items: [{ id: 'x' }] },
    { id: 'b', items: [{ id: 'x' }] },
  ]);
  expect(errors).toHaveLength(1);
  expect(parent.instances.$state.getState()).toBe(start);
  doc.reconcile([
    { id: 'a', items: [] },
    { id: 'b', items: [{ id: 'x' }] },
  ]);
  expect(items.instances.$state.getState()).toEqual({
    x: { owner: 'b', n: 7 },
  });
  doc.reconcile({ id: 'b', label: 'keep' });
  expect(items.instances.$ids.getState()).toEqual(['x']);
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
test('invalid replacement preserves data, aliases are ignored, hydration validates the root', () => {
  const rows = model({ n: 1 }, {}, { name: 'items' }).instances;
  rows.create({ id: 'a' });
  const before = rows.$state.getState();
  for (const bad of [
    { ids: ['a', 'a'], instances: before },
    { ids: [], instances: before },
    { ids: ['a'], instances: { a: null } },
    { ids: ['a'], instances: before, lastId: -1 },
  ]) {
    Reflect.apply(rows.restore, null, [bad]);
    expect(rows.$state.getState()).toBe(before);
    const scope = fork({ values: { items: bad } });
    expect(() => scope.getState(rows.$state)).toThrow(/snapshot/);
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

test('selection shares predicates and computed tracks missing links and edits', () => {
  const rows = model({ n: 1, link: '' });
  const i = rows.instances;
  i.create([{ id: 'a', payload: { link: 'b' } }, { id: 'c' }]);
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
    store.getState();
  calls.length = 0;
  scans = 0;
  i.update({ id: 'c', payload: { n: 2 } });
  expect(scans).toBe(2);
  expect(calls).toEqual(['c']);
  i.create({ id: 'b' });
  expect(values.getState().a).toBe(2);
  i.update({ id: 'a', payload: { link: 'c' } });
  expect(values.getState().a).toBe(3);
  calls.length = 0;
  i.delete('b');
  expect(calls).toEqual([]);
  i.delete('c');
  expect(values.getState().a).toBe(1);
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
