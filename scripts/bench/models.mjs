// Run pnpm bench:models on the same machine before and after changes.
// Compare medians and graph growth separately. GC timings are noisy.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';

const require = createRequire(
  new URL('../../packages/effector-models/package.json', import.meta.url),
);
const { child, computed, model, normalize } = require('./dist/index.cjs');
const {
  createEvent,
  createStore,
  fork,
  sample,
  scopeBind,
  serialize,
  version,
} = require('effector');
const { inspectGraph } = require('effector/inspect');
console.log(process.version, 'Effector', version);
const bind = (scope, unit) => scopeBind(unit, { scope });
const range = n => Array.from({ length: n }, (_, i) => 'i' + i);
function time(label, setup, run) {
  const ms = [];
  for (let i = 0; i < 6; i++) {
    const input = setup();
    const start = performance.now();
    run(input);
    if (i) ms.push(performance.now() - start);
  }
  console.log(label, ms.sort((a, b) => a - b)[2].toFixed(2), 'ms');
}
function repeat(n, fn) {
  for (let i = 0; i < n; i++) fn();
}
function describe() {
  const increment = createEvent();
  return { increment, value: createStore(0).on(increment, n => n + 1) };
}
for (const [kind, rows] of [
  ['object', model({ value: 0 }).instances],
  ['functional', model(describe).instances],
]) {
  const existing = rows.at('x');
  let units = 0;
  const stop = inspectGraph({
    fn(event) {
      if (event.type === 'unit') units++;
    },
  });
  global.gc();
  const before = process.memoryUsage().heapUsed;
  repeat(200, () => rows.at('x'));
  global.gc();
  console.log(
    kind,
    '200 repeated bindings',
    units,
    'new units',
    Math.round((process.memoryUsage().heapUsed - before) / 1024),
    'KiB retained',
    existing === rows.at('x') ? 'shared' : 'distinct',
  );
  stop();
  assert.equal(existing, rows.at('x'));
  assert.equal(units, 0);
}
for (const n of [1000, 10000]) {
  const lists = model({ name: '' }),
    items = model({ owner: '', value: 0 });
  const relation = child({ parent: lists, children: items, field: 'owner' });
  const plan = normalize(lists, { nested: { items: relation } });
  const ids = range(n);
  const docs = ids.map(id => ({ id, items: [{ id }] }));
  const scope = fork(),
    load = bind(scope, plan.set),
    remove = bind(scope, lists.instances.delete);
  time(
    'normalize ' + n,
    () => remove(ids),
    () => load(docs),
  );
  time(
    'cascade ' + n,
    () => load(docs),
    () => remove(ids),
  );
  assert.equal(scope.getState(items.instances.$count), 0);
  load(docs);
  let checks = 0,
    calculations = 0;
  const selected = items.instances
    .filter(row => {
      checks++;
      return row.value > 0;
    })
    .sortBy((a, b) => a.value - b.value);
  const values = computed(items, (row, id, get) => {
    calculations++;
    return (
      row.value +
      (Number(id.slice(1)) % 2 === 0
        ? (get('i' + (Number(id.slice(1)) + 1)) ?? 0)
        : 0)
    );
  });
  for (const store of [
    selected.$ids,
    selected.$items,
    selected.$count,
    selected.$state,
    values,
  ])
    scope.getState(store);
  const update = bind(scope, items.instances.update);
  let value = 0;
  time(
    'one edit with selection and computed ' + n,
    () => {
      checks = calculations = 0;
    },
    () => update({ id: 'i1', payload: { value: ++value } }),
  );
  assert.equal(scope.getState(values).i0, value);
  console.log('predicate calls', checks, 'computed calls', calculations);
  assert.equal(checks, n);
  assert.equal(calculations, 2);
}
for (const persistent of [false, true]) {
  const Rows = model(
    describe,
    persistent ? { name: 'bench' } : { serialize: 'ignore' },
  );
  const scope = fork();
  const entries = range(1000).map(id => ({ id }));
  bind(scope, Rows.instances.create)(entries);
  const tick = bind(scope, Rows.increment);
  time(
    '100 edits, 1000 processes, persistence ' + persistent,
    () => null,
    () => repeat(100, () => tick({ id: 'i0' })),
  );
  assert.equal(scope.getState(Rows.instances.$state).i0.value, 600);
  if (persistent)
    time(
      'serialize 1000 processes',
      () => null,
      () => JSON.stringify(serialize(scope)),
    );
  bind(scope, Rows.instances.delete)(scope.getState(Rows.instances.$ids));
}
const clock = createEvent(),
  seen = createEvent();
const readers = model(() => {
  sample({ clock, target: seen, batch: false });
  return {};
}).instances;
const a = fork(),
  b = fork();
const $calls = createStore(0).on(seen, n => n + 1);
bind(a, readers.create)({ id: 'a' });
const send = bind(a, clock);
for (const n of [0, 1000, 0]) {
  const ids = range(n);
  bind(b, readers.create)(ids.map(id => ({ id })));
  const local = range(100).map(id => ({ id: 'local-' + id }));
  const keys = local.map(({ id }) => id);
  const add = bind(a, readers.create),
    remove = bind(a, readers.delete);
  time(
    'create 100 with ' + n + ' foreign subscribers',
    () => remove(keys),
    () => add(local),
  );
  remove(keys);
  time(
    'delete 100 with ' + n + ' foreign subscribers',
    () => add(local),
    () => remove(keys),
  );
  const before = a.getState($calls);
  time(
    '1000 sends with ' + n + ' foreign subscribers',
    () => null,
    () => repeat(1000, () => send()),
  );
  assert.equal(a.getState($calls) - before, 6000);
  assert.equal(b.getState($calls), 0);
  bind(b, readers.delete)(ids);
}
