import {
  allSettled,
  createEvent,
  createStore,
  fork,
  sample,
  serialize,
} from 'effector';
import { expect, test } from 'vitest';
import { model } from '../lib';

const Products = model(
  { title: '', stock: 0, price: 0 },
  {
    renamed: (product, title: string) => ({ ...product, title }),
  },
);
const Inventory = Products.api({
  restocked: (product, n: number) => ({ ...product, stock: product.stock + n }),
});
const Pricing = Products.api({
  priceChanged: (product, price: number) => ({ ...product, price }),
});
const Warehouse = Inventory.api({
  emptied: product => ({ ...product, stock: 0 }),
});

test('extensions inherit commands and share one state per scope', async () => {
  const a = fork(),
    b = fork();
  const tea = Warehouse.instances.at('tea');
  expect(Inventory.renamed).toBe(Products.renamed);
  expect(Warehouse.restocked).toBe(Inventory.restocked);
  expect(Inventory.instances.$state).toBe(Pricing.instances.$state);
  expect(Products).not.toHaveProperty('restocked');
  expect(tea).not.toHaveProperty('priceChanged');
  expect(Inventory.instances.at('tea')).not.toHaveProperty('emptied');
  for (const scope of [a, b])
    await allSettled(Products.instances.create, {
      scope,
      params: { id: 'tea', payload: { stock: 2 } },
    });
  await allSettled(tea.renamed, { scope: a, params: 'Tea' });
  await allSettled(tea.restocked, { scope: a, params: 3 });
  await allSettled(Pricing.priceChanged, {
    scope: a,
    params: { id: 'tea', payload: 4 },
  });
  expect(a.getState(tea.instance.$state)).toEqual({
    title: 'Tea',
    stock: 5,
    price: 4,
  });
  expect(b.getState(tea.instance.$state)).toEqual({
    title: '',
    stock: 2,
    price: 0,
  });
  expect(serialize(a)).toEqual({});
  await allSettled(Inventory.instances.delete, { scope: a, params: 'tea' });
  expect(a.getState(tea.instance.$state)).toBeNull();
  expect(b.getState(Products.instances.$ids)).toEqual(['tea']);
});

test('each call resolves the selected id, including two writes in one tick', async () => {
  const select = createEvent<string | null>();
  const $id = createStore<string | null>(null).on(select, (_, id) => id);
  const selected = Inventory.instances.at($id);
  const twice = createEvent<number>();
  sample({ clock: twice, target: [selected.restocked, selected.restocked] });
  const scope = fork();
  await allSettled(Products.instances.create, {
    scope,
    params: [{ id: 'a' }, { id: 'b' }],
  });
  await allSettled(twice, { scope, params: 5 });
  await allSettled(select, { scope, params: 'b' });
  await allSettled(twice, { scope, params: 1 });
  await allSettled(select, { scope, params: 'a' });
  await allSettled(selected.restocked, { scope, params: 3 });
  expect(scope.getState(Products.instances.$state)).toMatchObject({
    a: { stock: 3 },
    b: { stock: 2 },
  });
});

test('state and reducers are ordinary fields, invalid extensions fail before registration', () => {
  const Plain = model({ state: 'draft', reducers: 0, kind: 'text' });
  expect(() =>
    Reflect.apply(Plain.api, Plain, [{ state: () => null }]),
  ).toThrow(/state/);
  expect(() =>
    Reflect.apply(Inventory.api, Inventory, [{ renamed: () => null }]),
  ).toThrow(/renamed/);
  for (const key of [
    'api',
    'instance',
    'instances',
    'then',
    'toJSON',
    '@@unitShape',
  ]) {
    expect(() => Reflect.apply(model, null, [{ [key]: 0 }])).toThrow(key);
    expect(() =>
      Reflect.apply(Products.api, Products, [{ [key]: () => null }]),
    ).toThrow(key);
  }
  expect(() => Reflect.apply(model, null, [{}, { name: 'invalid' }])).toThrow(
    /name/,
  );
});

test('writes in one tick use the latest state, including create before a command', async () => {
  const start = createEvent();
  sample({
    clock: start,
    target: [
      Products.instances.create.prepend(() => ({
        id: 'a',
        payload: { stock: 2 },
      })),
      Inventory.restocked.prepend(() => ({ id: 'a', payload: 1 })),
      Products.instances.create.prepend(() => ({
        id: 'a',
        payload: { stock: 9 },
      })),
    ],
  });
  const scope = fork();
  await allSettled(start, { scope });
  expect(scope.getState(Products.instances.$state).a?.stock).toBe(3);
  await allSettled(Inventory.restocked, {
    scope,
    params: [
      { id: 'a', payload: 2 },
      { id: 'a', payload: 3 },
    ],
  });
  expect(scope.getState(Products.instances.$state).a?.stock).toBe(8);
});

test('object writes preserve defaults, order, references and per-id lifecycle', async () => {
  const Todos = model({ title: '', done: false });
  const i = Todos.instances;
  const $events = createStore<unknown[]>([], { serialize: 'ignore' })
    .on(i.created, (log, e) => [...log, ['create', e]])
    .on(i.deleted, (log, e) => [...log, ['delete', e]]);
  const scope = fork();
  await allSettled(i.create, {
    scope,
    params: [
      { id: 'a', payload: { title: 'Milk' } },
      { id: 'a', payload: { title: 'Oops' } },
      { id: 'b' },
    ],
  });
  expect(scope.getState($events)).toEqual([
    [
      'create',
      {
        id: 'a',
        payload: { title: 'Milk' },
        state: { title: 'Milk', done: false },
      },
    ],
    [
      'create',
      { id: 'b', payload: undefined, state: { title: '', done: false } },
    ],
  ]);
  await allSettled(i.update, {
    scope,
    params: { id: ['a', 'missing'], payload: { done: true } },
  });
  await allSettled(i.upsert, {
    scope,
    params: [{ id: 'a', payload: { title: 'Coffee' } }, { id: 'c' }],
  });
  const before = scope.getState(i.$state);
  expect(before.a).toEqual({ title: 'Coffee', done: true });
  expect(before.missing).toBeUndefined();
  await allSettled(i.set, {
    scope,
    params: [{ id: 'c' }, { id: 'a', payload: { title: 'Coffee' } }],
  });
  expect(scope.getState(i.$ids)).toEqual(['c', 'a']);
  expect(scope.getState(i.$state).c).toBe(before.c);
  expect(scope.getState(i.$state).a).toEqual({ title: 'Coffee', done: false });
  expect(scope.getState($events).at(-1)).toEqual([
    'delete',
    { id: 'b', state: before.b },
  ]);
  await allSettled(i.rename, { scope, params: { from: 'a', to: 'c' } });
  expect(scope.getState(i.$ids)).toEqual(['c', 'a']);
  await allSettled(i.at('a').instance.rename, { scope, params: 'd' });
  expect(scope.getState(i.$ids)).toEqual(['c', 'd']);
});

test('generated ids are shared, survive undo and hydrate in a single snapshot', async () => {
  const Base = model(
    { n: 0 },
    {},
    { name: 'named', createId: n => 'item-' + n },
  );
  const More = Base.api({ inc: r => ({ n: r.n + 1 }) });
  const i = Base.instances;
  const scope = fork({ values: [i.seed({ 'item-1': { n: 1 } })] });
  const $seen = createStore(0, { serialize: 'ignore' })
    .on(i.created, n => n + 1)
    .on(i.deleted, n => n + 1);
  const result = await allSettled(i.addFx, {
    scope,
    params: [{ payload: { n: 2 } }, {}],
  });
  expect(result).toEqual({ status: 'done', value: ['item-2', 'item-3'] });
  await allSettled(i.move, { scope, params: { id: 'item-3', to: 0 } });
  const snapshot = scope.getState(i.$snapshot);
  await allSettled(More.instances.addFx, { scope, params: undefined });
  await allSettled(i.restore, { scope, params: snapshot });
  expect(scope.getState($seen)).toBe(3);
  expect(scope.getState(i.$ids)).toEqual(['item-3', 'item-1', 'item-2']);
  const values = JSON.parse(JSON.stringify(serialize(scope)));
  expect(values).toEqual({ named: { ...snapshot, lastId: 4 } });
  const client = fork({ values });
  expect(client.getState(i.$state)).toEqual(snapshot.instances);
  expect(
    await allSettled(i.addFx, { scope: client, params: undefined }),
  ).toEqual({ status: 'done', value: ['item-5'] });
});

test('a repeating generator rejects a batch without committing any ids', async () => {
  const i = model(
    { n: 0 },
    {},
    { name: 'ignored', serialize: 'ignore', createId: () => 'same' },
  ).instances;
  const scope = fork();
  const result = await allSettled(i.addFx, { scope, params: [{}, {}] });
  expect(result).toMatchObject({
    status: 'fail',
    value: { name: 'KeyTakenError' },
  });
  expect(scope.getState(i.$ids)).toEqual([]);
  await allSettled(i.addFx, { scope, params: undefined });
  expect(scope.getState(i.$ids)).toEqual(['same']);
  expect(serialize(scope)).toEqual({});
});

test('a null binding never resets or deletes the whole list', async () => {
  const i = Products.instances;
  const select = createEvent<string | null>();
  const $id = createStore<string | null>(null).on(select, (_, id) => id);
  const bound = i.at($id).instance;
  const scope = fork();
  await allSettled(i.create, {
    scope,
    params: [
      { id: 'a', payload: { stock: 2 } },
      { id: 'b', payload: { stock: 7 } },
    ],
  });
  await allSettled(bound.reset, { scope });
  await allSettled(bound.delete, { scope });
  expect(scope.getState(i.$state)).toMatchObject({
    a: { stock: 2 },
    b: { stock: 7 },
  });
  await allSettled(select, { scope, params: 'a' });
  await allSettled(bound.reset, { scope });
  expect(scope.getState(i.$state)).toMatchObject({
    a: { stock: 0 },
    b: { stock: 7 },
  });
  await allSettled(i.reset, { scope, params: undefined });
  expect(scope.getState(i.$state)).toMatchObject({
    a: { stock: 0 },
    b: { stock: 0 },
  });
});

test('generated rows preserve omitted payloads and publish the full batch first', async () => {
  const i = model({ value: 0 }, {}, { createId: String }).instances;
  const $seen = createStore<unknown[]>([], { serialize: 'ignore' }).on(
    sample({
      clock: i.created,
      source: i.$ids,
      batch: false,
      fn: (ids, event) => ({ ids, event }),
    }),
    (log, item) => [...log, item],
  );
  const scope = fork();
  await allSettled(i.addFx, { scope, params: [] });
  await allSettled(i.addFx, { scope, params: [{}, { payload: { value: 5 } }] });
  expect(scope.getState($seen)).toEqual([
    {
      ids: ['1', '2'],
      event: { id: '1', payload: undefined, state: { value: 0 } },
    },
    {
      ids: ['1', '2'],
      event: { id: '2', payload: { value: 5 }, state: { value: 5 } },
    },
  ]);
});

test('one binding survives delete and recreation, including deletion by a reducer', async () => {
  const Rows = model({ value: 0 }).api({ remove: () => null });
  const row = Rows.instances.at('x');
  const $log = createStore<unknown[]>([], { serialize: 'ignore' })
    .on(row.instance.created, (log, payload) => [...log, payload])
    .on(row.instance.deleted, (log, state) => [...log, state]);
  const scope = fork();
  await allSettled(row.instance.create, { scope, params: { value: 1 } });
  await allSettled(row.instance.update, { scope, params: { value: 2 } });
  await allSettled(row.remove, { scope });
  expect(scope.getState(row.instance.$state)).toBeNull();
  await allSettled(row.instance.create, { scope, params: undefined });
  expect(scope.getState(row.instance.$state)).toEqual({ value: 0 });
  expect(scope.getState($log)).toEqual([{ value: 1 }, { value: 2 }, undefined]);
});

test('ordered stores are shared across extensions and preserve domain ids', async () => {
  const Base = model({ id: 0 });
  const More = Base.api({ increment: row => ({ id: row.id + 1 }) });
  const { $count, $items, move, create } = Base.instances;
  expect(More.instances.$items).toBe($items);
  expect(More.instances.$count).toBe($count);
  const scope = fork();
  await allSettled(create, {
    scope,
    params: [{ id: '2', payload: { id: 5 } }, { id: '1' }],
  });
  expect(scope.getState($items)).toEqual([{ id: 5 }, { id: 0 }]);
  await allSettled(move, { scope, params: { id: '1', to: 0 } });
  await allSettled(More.increment, { scope, params: { id: '2' } });
  expect(scope.getState($items)).toEqual([{ id: 0 }, { id: 6 }]);
  expect(scope.getState($count)).toBe(2);
});

test('restore and a command in the same tick keep the declared order', async () => {
  const row = model(
    { value: 0 },
    { inc: state => ({ value: state.value + 1 }) },
  );
  const start = createEvent();
  sample({
    clock: start,
    target: [
      row.instances.restore.prepend(() => ({
        ids: ['a'],
        instances: { a: { value: 3 } },
        lastId: 0,
      })),
      row.inc.prepend(() => ({ id: 'a' })),
    ],
  });
  const scope = fork();
  await allSettled(start, { scope });
  expect(scope.getState(row.instances.$state).a).toEqual({ value: 4 });
});

test('same-tick commands capture the state at creation and deletion', async () => {
  const row = model(
    { value: 0 },
    { inc: state => ({ value: state.value + 1 }) },
  );
  const i = row.instances;
  const $seen = createStore<number[]>([], { serialize: 'ignore' })
    .on(i.created, (log, e) => [...log, e.state.value])
    .on(i.deleted, (log, e) => [...log, e.state.value]);
  const start = createEvent();
  sample({
    clock: start,
    target: [
      i.create.prepend(() => ({ id: 'a' })),
      row.inc.prepend(() => ({ id: 'a' })),
      i.delete.prepend(() => 'a'),
      i.create.prepend(() => ({ id: 'a', payload: { value: 5 } })),
    ],
  });
  const scope = fork();
  await allSettled(start, { scope });
  expect(scope.getState($seen)).toEqual([0, 1, 5]);
});

test('two additions in the same tick allocate independently in each fork', async () => {
  const base = model({ n: 0 }, {}, { createId: String });
  const other = base.api({ increment: state => ({ n: state.n + 1 }) });
  const start = createEvent();
  sample({
    clock: start,
    target: [
      base.instances.addFx.prepend<void>(() => [{ payload: { n: 1 } }, {}]),
      other.instances.addFx.prepend<void>(() => ({ payload: { n: 3 } })),
    ],
  });
  const $issued = createStore<unknown[]>([], { serialize: 'ignore' }).on(
    base.instances.addFx.done,
    (log, call) => [...log, call],
  );
  const a = fork(),
    b = fork();
  await Promise.all([
    allSettled(start, { scope: a }),
    allSettled(start, { scope: b }),
  ]);
  for (const scope of [a, b]) {
    const issued = scope.getState($issued);
    expect(issued).toHaveLength(2);
    expect(issued).toContainEqual({
      params: [{ payload: { n: 1 } }, {}],
      result: ['1', '2'],
    });
    expect(issued).toContainEqual({
      params: { payload: { n: 3 } },
      result: ['3'],
    });
    expect(scope.getState(base.instances.$state)).toEqual({
      '1': { n: 1 },
      '2': { n: 0 },
      '3': { n: 3 },
    });
  }
});
