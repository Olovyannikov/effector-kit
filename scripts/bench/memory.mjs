// Memory of one instance of a model, by what its description creates.
// The figures in the docs come from here.
//
//   pnpm bench:memory
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (typeof globalThis.gc !== 'function') {
  console.error('Run with node --expose-gc');
  process.exit(1);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(
  join(root, 'packages/effector-models/package.json'),
);
const effector = require('effector');
const { model } = require(
  join(root, 'packages/effector-models/dist/index.cjs'),
);
const { createQuery } = require('@farfetched/core');
const { createQuery: createRefetchQuery } = require('effector-refetch');

const {
  allSettled,
  combine,
  createEffect,
  createEvent,
  createStore,
  fork,
  sample,
} = effector;

const descriptions = {
  'a store with an event': () => {
    const set = createEvent();
    const $value = createStore(0).on(set, (_, value) => value);

    return { value: $value, set };
  },
  'one plain effect': () => {
    const loadFx = createEffect(() => {});

    return { loadFx };
  },
  // The model at the top of the Models page.
  'the Submission model': () => {
    const submit = createEvent();
    const reset = createEvent();
    const $submitted = createStore(false);
    const submitFx = createEffect(() => {});
    const unsubmitFx = createEffect(() => {});
    const $pending = combine(
      submitFx.pending,
      unsubmitFx.pending,
      (submitting, unsubmitting) => submitting || unsubmitting,
    );

    sample({ clock: submit, target: submitFx });
    sample({ clock: reset, target: unsubmitFx });
    $submitted.on(submitFx.done, () => true).on(unsubmitFx.done, () => false);

    return { $submitted, $pending, submit, reset };
  },
  'a Farfetched query': () => {
    const query = createQuery({ handler: async () => 0 });

    return { start: query.start, data: query.$data };
  },
  'an effector-refetch query': () => {
    const query = createRefetchQuery({ handler: async () => 0 });

    return { start: query.start, data: query.$data };
  },
};

const COUNT = 200;

const heap = async () => {
  for (let round = 0; round < 5; round += 1) {
    globalThis.gc();
    await new Promise(done => setTimeout(done, 0));
  }

  return process.memoryUsage().heapUsed;
};

let runs = 0;

for (const [label, describe] of Object.entries(descriptions)) {
  runs += 1;

  const Rows = model(describe, {
    name: `bench-${runs}`,
    serialize: 'ignore',
  });
  const scope = fork();
  const ids = Array.from({ length: COUNT }, (_, index) => `i${index}`);

  // The first instance warms up the description and the shared units.
  await allSettled(Rows.instances.create, { scope, params: { id: 'warmup' } });

  const before = await heap();

  await allSettled(Rows.instances.create, {
    scope,
    params: ids.map(id => ({ id })),
  });

  if (scope.getState(Rows.instances.$ids).length !== COUNT + 1)
    throw Error('Failed to build ' + label);
  const after = await heap();
  const perInstance = (after - before) / COUNT / 1024;

  console.log(`${label}: ${perInstance.toFixed(0)} KiB per instance`);
}

// Compare the cost of storing the same data without creating any bindings.
const { inspectGraph } = require('effector/inspect');
const defaults = { value: 0 };
const events = { set: (_, value) => ({ value }) };
const batch = Array.from({ length: 1000 }, (_, i) => ({ id: String(i) }));
const lists = {
  object: model(defaults, events).instances,
  functional: model(descriptions['a store with an event'], {
    serialize: 'ignore',
  }).instances,
};

for (const [label, rows] of Object.entries(lists)) {
  const scope = fork();
  await allSettled(rows.create, { scope, params: { id: 'warmup' } });
  let units = 0;
  const stop = inspectGraph({
    fn(event) {
      if (event.type === 'unit') units += 1;
    },
  });
  const before = await heap();
  await allSettled(rows.create, { scope, params: batch });
  const growth = (await heap()) - before;
  stop();
  if (scope.getState(rows.$ids).length !== batch.length + 1)
    throw Error('Failed to build ' + label);
  console.log(
    `${label}, ${batch.length} rows: ${Math.round(growth / 1024)} KiB, ${units} new units`,
  );
}
