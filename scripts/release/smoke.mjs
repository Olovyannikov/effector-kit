// Installs the packed `@effector-tools/models` and
// `@effector-tools/forms` into an empty project and checks what a
// consumer gets: ESM and CJS entry points and the types
// under both `node16` and `bundler` module resolution.
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const packageDirs = ['effector-models', 'effector-forms'].map(name =>
  join(root, 'packages', name),
);
const base = process.env.SMOKE_DIR ?? tmpdir();

mkdirSync(base, { recursive: true });

const dir = mkdtempSync(join(base, 'effector-models-smoke-'));
const run = (command, args, cwd = dir) =>
  execFileSync(command, args, { cwd, stdio: 'inherit' });

try {
  for (const packageDir of packageDirs) {
    run('pnpm', ['build'], packageDir);
    run('pnpm', ['pack', '--pack-destination', dir], packageDir);
  }

  const tarball = name => {
    const file = readdirSync(dir).find(
      file =>
        file.startsWith(`effector-tools-${name}-`) && file.endsWith('.tgz'),
    );
    if (!file) throw new Error(`Missing ${name} tarball`);
    return `./${file}`;
  };

  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'smoke', private: true, type: 'module' }, null, 2),
  );
  run('npm', [
    'install',
    '--no-audit',
    '--no-fund',
    '--loglevel=error',
    tarball('forms'),
    'effector',
    'effector-react',
    'effector-solid',
    'react',
    'react-dom',
    'solid-js@1',
    'effector-vue',
    'vue',
    '@types/react',
    'typescript',
    'jsdom@26',
  ]);

  copyFileSync(join(root, 'scripts/release/forms.mjs'), join(dir, 'forms.mjs'));
  run('node', ['forms.mjs']);
  run('npm', [
    'install',
    '--no-audit',
    '--no-fund',
    '--loglevel=error',
    tarball('models'),
  ]);

  const adapterChecks = `
function expectExports(entry, expected) {
  const keys = Object.keys(entry).sort().join(',');
  if (keys !== expected) throw Error('Unexpected public API: ' + keys);
}
expectExports(rootApi, 'KeyTakenError,child,computed,model,normalize,ref,spawn,union');
for (const adapter of [react, solid, vue]) expectExports(adapter, 'useModel');
{
  const Total = model({ value: 0 }).api({
    add: (row, n) => ({ value: row.value + n }),
  });
  const Items = union({ total: Total, label: model({ text: '' }) });
  const Jobs = model(({ reset }) => {
    const edit = createEvent();
    const value = createStore(0).on(edit, (_, n) => n).reset(reset);
    return { value, edit };
  });
  const scope = fork({ values: [Total.instances.seed({ a: { value: 2 } })] });
  await allSettled(Jobs.instances.create, { scope, params: { id: 'a' } });
  function check(useModel, read, expected) {
    const row = read(useModel(Total, () => 'a'));
    const item = read(useModel(Items, () => ({ kind: 'total', id: 'a' })));
    const job = read(useModel(Jobs, 'a'));
    if (row?.value !== expected || item?.kind !== 'total' || job?.instance.id !== 'a')
      throw Error('adapter selected the wrong instance');
    item.add(1);
    job.edit(3);
    if (scope.getState(Total.instances.$state).a.value !== expected + 1 ||
        scope.getState(Jobs.instances.$state).a.value !== 3)
      throw Error('adapter lost the provider scope');
    job.instance.reset();
    if (scope.getState(Jobs.instances.$state).a.value !== 0)
      throw Error('job reset failed');
  }
  createRoot(dispose => {
    try {
      const result = createComponent(SolidProvider, {
        value: scope,
        get children() {
          check(solid.useModel, view => view(), 2);
          return null;
        },
      });
      if (typeof result === 'function') result();
    } finally { dispose(); }
  });
  const app = createApp({ render: () => null });
  app.use(EffectorScopePlugin({ scope }));
  const effects = effectScope();
  try {
    app.runWithContext(() => effects.run(() => check(vue.useModel, view => view.value, 3)));
  } finally { effects.stop(); }
}
`;
  const scenario = `
{
  const Base = model({ value: 0 });
  const Counters = Base.api({ increment: row => ({ value: row.value + 1 }) });
  const row = Counters.instances.at('c');
  const scope = fork();
  await allSettled(Base.instances.create, { scope, params: { id: 'c' } });
  await allSettled(row.increment, { scope });
  if (scope.getState(Base.instances.$state).c.value !== 1 || 'increment' in Base)
    throw Error('object model extension failed');
  const Selected = Counters.instances.filter(row => row.value > 0).sortBy((a, b) => a.value - b.value);
  const Details = model({ counter: '' });
  const details = child({ parent: Counters, children: Details, field: 'counter' });
  const load = normalize(Counters, { nested: { details } });
  const $values = computed(Counters, row => row.value);
  await allSettled(load.set, { scope, params: [{ id: 'c', value: 1, details: [{ id: 'd' }] }] });
  if (scope.getState($values).c !== 1) throw Error('computed model value failed');
  if (scope.getState(details.$idsByParent).c[0] !== 'd') throw Error('model child failed');
  const Items = union({ counter: Counters, detail: Details });
  const Links = model({ items: [] });
  ref({ from: Links, to: Items, field: 'items' });
  const address = { kind: 'counter', id: 'c' };
  await allSettled(Links.instances.create, { scope, params: { id: 'l', payload: { items: [address] } } });
  function Counter() {
    const view = react.useModel(Items, address);
    if (view?.kind !== 'counter') throw Error('wrong union member');
    if (typeof view?.increment !== 'function' || view.instance.id !== 'c') throw Error('object binding failed');
    return String(view.value);
  }
  const html = renderToString(createElement(Provider, { value: scope }, createElement(Counter)));
  if (html !== '1') throw Error('React read the wrong counter');
  await allSettled(Selected.delete, { scope });
  if (scope.getState(Links.instances.$state).l.items.length) throw Error('reference cleanup failed');
  if (scope.getState(Details.instances.$count) !== 0) throw Error('selection cascade failed');
}
{
  const Jobs = model(({ created, reset }) => {
    const edit = createEvent();
    const runFx = createEffect(n => n * 2);
    const value = createStore(0).on([created, edit], (_, n) => n).reset(reset);
    return { value, edit, edited: edit.map(n => n), runFx };
  }, { name: 'smoke-jobs' });
  const job = Jobs.instances.at('j');
  const scope = fork();
  let edited;
  createWatch({ unit: Jobs.outputs.edited, scope, fn: data => (edited = data) });
  await allSettled(Jobs.instances.create, { scope, params: { id: 'j', payload: 1 } });
  await allSettled(job.edit, { scope, params: 2 });
  if (edited?.id !== 'j' || edited.payload !== 2) throw new Error('edit failed');
  const client = fork({ values: JSON.parse(JSON.stringify(serialize(scope))) });
  await allSettled(Jobs.instances.activate, { scope: client });
  if (client.getState(job.instance.$state)?.value !== 2) throw new Error('restore failed');
  function Job() {
    const row = react.useModel(Jobs, 'j');
    if (typeof row?.edit !== 'function') throw new Error('missing job command');
    return String(row.value);
  }
  const html = renderToString(createElement(Provider, { value: client }, createElement(Job)));
  if (html !== '2') throw new Error('React read the wrong row');
  const result = await allSettled(spawn(Jobs.runFx), { scope, params: 3 });
  if (result.status !== 'done' || result.value !== 6 || scope.getState(Jobs.instances.$ids).length !== 1)
    throw new Error('spawn failed');

  const conflict = await allSettled(spawn(Jobs.runFx, { key: () => 'j' }), { scope, params: 3 });
  if (conflict.status !== 'fail' || !(conflict.value instanceof rootApi.KeyTakenError))
    throw Error('spawn must expose the exported KeyTakenError');

  const added = await allSettled(Jobs.instances.addFx, { scope, params: { payload: 4 } });
  if (added.status !== 'done' || scope.getState(Jobs.instances.$state)[added.value[0]].value !== 4)
    throw Error('generated instance failed');
  await allSettled(job.instance.reset, { scope });
  if (scope.getState(job.instance.$state)?.value !== 0) throw Error('bound reset failed');

  const Pings = legacyModel(() => ({ ping: createEvent() }), { name: 'smoke-pings' });
  let pinged;
  createWatch({ unit: Pings.emitted.ping, scope, fn: call => (pinged = call.id) });
  await allSettled(Pings.create, { scope, params: 'p' });
  await allSettled(Pings.events.ping, { scope, params: { id: 'p' } });
  if (pinged !== 'p') throw new Error('legacy entry is broken');
}
const scope = fork();

const order = form({
  name: 'smoke-order',
  initial: { customer: '' },
  validate: { customer: required() },
  lists: { items: { initial: { title: '' } } },
});
let submitted;

createWatch({ unit: order.submitted, scope, fn: payload => (submitted = payload) });
await allSettled(order.submit, { scope, params: {} });

if (scope.getState(order.$state).default.errors.customer !== 'Required') {
  throw new Error('the form was not validated');
}

await allSettled(order.change, { scope, params: { field: 'customer', value: 'Ann' } });
await allSettled(order.lists.items.append, { scope, params: { values: { title: 'Tea' } } });
await allSettled(order.submit, { scope, params: {} });

if (submitted?.values.items[0].title !== 'Tea') {
  throw new Error('the form was not submitted');
}
`;

  writeFileSync(
    join(dir, 'esm.mjs'),
    `import { allSettled, createEffect, createEvent, createStore, createWatch, fork, serialize } from 'effector';
import * as rootApi from '@effector-tools/models';
import { child, computed, model, normalize, ref, spawn, union } from '@effector-tools/models';
import { model as legacyModel } from '@effector-tools/models/legacy';
import * as react from '@effector-tools/models/react';
import { createElement } from 'react';
import { Provider } from 'effector-react';
import { renderToString } from 'react-dom/server';
import * as solid from '@effector-tools/models/solid';
import { Provider as SolidProvider } from 'effector-solid';
import { createRoot, createComponent } from 'solid-js';
import { createApp, effectScope } from 'vue';
import { EffectorScopePlugin } from 'effector-vue/composition';
import { form, required } from '@effector-tools/forms';
import * as formsReact from '@effector-tools/forms/react';
import * as formsSolid from '@effector-tools/forms/solid';
import * as vue from '@effector-tools/models/vue';
import * as formsVue from '@effector-tools/forms/vue';

if (typeof formsVue.useField !== 'function') {
  throw new Error('forms vue entry is broken');
}

if (typeof formsSolid.useField !== 'function') {
  throw new Error('forms solid entry is broken');
}

if (typeof formsReact.useField !== 'function') {
  throw new Error('forms react entry is broken');
}

if (typeof ref !== 'function' || typeof union !== 'function') {
  throw new Error('relations are not exported');
}
if (
  [react, solid, vue].some(entry => typeof entry.useModel !== 'function')
) {
  throw new Error('useModel is not exported');
}
${scenario}
${adapterChecks}
console.log('esm ok');
`,
  );
  writeFileSync(
    join(dir, 'cjs.cjs'),
    `const { allSettled, createEffect, createEvent, createStore, createWatch, fork, serialize } = require('effector');
const rootApi = require('@effector-tools/models');
const { child, computed, model, normalize, ref, spawn, union } = rootApi;
const { model: legacyModel } = require('@effector-tools/models/legacy');
const react = require('@effector-tools/models/react');
const solid = require('@effector-tools/models/solid');
const vue = require('@effector-tools/models/vue');
const { Provider: SolidProvider } = require('effector-solid');
const { createRoot, createComponent } = require('solid-js');
const { createApp, effectScope } = require('vue');
const { EffectorScopePlugin } = require('effector-vue/composition');
const { createElement } = require('react');
const { Provider } = require('effector-react');
const { renderToString } = require('react-dom/server');
const { form, required } = require('@effector-tools/forms');
const formsReact = require('@effector-tools/forms/react');

if (typeof require('@effector-tools/forms/vue').useForm !== 'function') {
  throw new Error('forms vue entry is broken');
}

if (typeof require('@effector-tools/forms/solid').useForm !== 'function') {
  throw new Error('forms solid entry is broken');
}

if (typeof formsReact.useForm !== 'function') {
  throw new Error('forms react entry is broken');
}


(async () => {${scenario}
${adapterChecks}
  console.log('cjs ok');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
`,
  );
  writeFileSync(
    join(dir, 'types.ts'),
    `import {
  child,
  union, ref,
  computed, model, normalize, spawn, type Context,
  type UnionRef,
} from '@effector-tools/models';
import { form, required } from '@effector-tools/forms';
import { useField, useListField } from '@effector-tools/forms/react';

import { createEffect, createEvent, createStore, type Effect } from 'effector';
import { model as legacyModel } from '@effector-tools/models/legacy';
import { useModel } from '@effector-tools/models/react';
import { useModel as useSolidModel } from '@effector-tools/models/solid';
import { useModel as useVueModel } from '@effector-tools/models/vue';

const Inventory = model({ stock: 0 }, { clear: () => ({ stock: 0 }) });
const Warehouse = Inventory.api({ add: (row, n: number) => ({ stock: row.stock + n }) });
Warehouse.instances.at('a').add(1);
Warehouse.clear({ id: 'a' });
const Lines = model({ owner: '', count: 0 });
const lines = child({ parent: Warehouse, children: Lines, field: 'owner' });
normalize(Warehouse, { nested: { lines } }).set([{ id: 'a', stock: 1, lines: [{ id: 'b', count: 2 }] }]);
computed(Warehouse, row => row.stock).map(values => values.a);
// @ts-expect-error a parent id must be a string
child({ parent: Warehouse, children: Lines, field: 'count' });
Warehouse.instances.filter(createStore(2), (row, min) => row.stock > min)
  .sortBy((a, b) => a.stock - b.stock).update({ stock: 5 });
const Products = union({ warehouse: Warehouse, line: Lines });
type ProductRef = UnionRef<typeof Products.models>;
const Links = model({ product: null as ProductRef | null });
ref({ from: Links, to: Products, field: 'product' });
export function useProduct(address: ProductRef) {
  const view = useModel(Products, address);
  const solid = useSolidModel(Products, () => address)();
  const vue = useVueModel(Products, () => address).value;
  if (solid?.kind === 'warehouse') solid.add(1);
  if (vue?.kind === 'warehouse') vue.add(1);
  // @ts-expect-error a line has no warehouse commands
  if (solid?.kind === 'line') solid.add(1);
  // @ts-expect-error a line has no warehouse commands
  if (vue?.kind === 'line') vue.add(1);
  if (view?.kind === 'warehouse') view.add(1);
  if (view?.kind === 'line') {
    view.instance.update({ count: 2 });
    // @ts-expect-error a line has no warehouse commands
    view.add(1);
  }
}
export function useWarehouse() {
  useSolidModel(Warehouse, 'a')()?.add(1);
  useVueModel(Warehouse, 'a').value?.add(1);
  const view = useModel(Warehouse, 'a');
  view?.add(1);
  view?.instance.update({stock: 1});
  // @ts-expect-error the bound command expects a number
  view?.add('1');
}
// @ts-expect-error parent does not inherit extension commands
Inventory.add({ id: 'a', payload: 1 });
// @ts-expect-error typed payloads must survive bundling
Warehouse.instances.at('a').add('1');

const Jobs = model(({ created }: Context<number>) => ({
  value: createStore(0).on(created, (_, n) => n),
  edit: createEvent<number>(),
  runFx: createEffect((n: number) => String(n)),
}));
Jobs.instances.create({ id: 'a', payload: 1 });
Jobs.instances.at('a').edit(2);
Jobs.instances.at('a').instance.reset();
const generated: Promise<string[]> = Jobs.instances.addFx([{ payload: 2 }]);
// @ts-expect-error a numeric creation payload is required
Jobs.instances.addFx();
Jobs.instances.created.map(({ state }) => state.value.toFixed());
const Projects = model(() => ({
  clear: createEvent(),
  Tasks: model(() => ({ reset: createEvent() })),
}));
const project = Projects.instances.at('p');
project.clear();
project.instance.models.Tasks.instances.create({ id: 't' });
project.instance.models.Tasks.instances.at('t').reset();
// @ts-expect-error inline parameterless commands must retain void
project.clear('unexpected');
// @ts-expect-error a numeric payload is required
Jobs.edit({ id: 'a', payload: '2' });
const runFx: Effect<number, string, unknown> = spawn(Jobs.runFx);
// @ts-expect-error spawn takes a local effect, not a model and a handler
spawn(Jobs, () => undefined);
legacyModel(() => ({ done: createEvent() }), { name: 'old' }).create('a');
export function useJobChecks() {
  useModel(Jobs, 'a')?.instance.reset();
  useSolidModel(Jobs, 'a')()?.instance.delete();
  useVueModel(Jobs, 'a').value?.instance.reset();
  // @ts-expect-error only object views have update
  useSolidModel(Jobs, 'a')()?.instance.update({ value: 1 });
  // @ts-expect-error only object views have rename
  useVueModel(Jobs, 'a').value?.instance.rename('b');
  const values: (number | undefined)[] = [
    useModel(Jobs, 'a')?.value,
    useSolidModel(Jobs, 'a')()?.value,
    useVueModel(Jobs, 'a').value?.value,
  ];
  return values;
}

const order = form({
  name: 't-order',
  initial: { customer: '', urgent: false },
  validate: { customer: required() },
  lists: { items: { initial: { title: '', qty: 1 } } },
});

order.$state.map(instances => instances.default?.values.customer);

export function useFormChecks() {
  const urgent: boolean = useField(order, 'urgent').value;
  const qty: number = useListField(order, 'items', 'r1', 'qty').value;

  // @ts-expect-error there is no such field
  useField(order, 'missing');
  // @ts-expect-error the value of \`urgent\` is a boolean
  order.change({ field: 'urgent', value: 'yes' });

  return { urgent, qty };
}

import * as api from '@effector-tools/models';
import * as hooks from '@effector-tools/models/react';
// @ts-expect-error collection was replaced by the object overload
api.collection;
// @ts-expect-error selections start at instances
api.lens;
// @ts-expect-error useModel binds both model forms
hooks.useInstance;
// @ts-expect-error object writes use payload
Warehouse.instances.create({ id: 'a', data: {} });
// @ts-expect-error aliases are retired
Warehouse.instances.alias;
// @ts-expect-error the old key option was replaced by field
child({ parent: Warehouse, children: Warehouse, key: 'id' });
import { useField as useSolidField } from '@effector-tools/forms/solid';
import { useField as useVueField } from '@effector-tools/forms/vue';

export function vueChecks() {
  const urgent: boolean = useVueField(order, 'urgent', () => 'one').value;
  // @ts-expect-error there is no such field
  useVueField(order, 'missing');
  return urgent;
}
export function solidFormChecks() {
  const urgent: boolean = useSolidField(order, 'urgent', () => 'one').value;

  // @ts-expect-error there is no such field
  useSolidField(order, 'missing');

  return urgent;
}

`,
  );

  const examples = readFileSync(
    join(root, 'docs/adr/0002/examples.md'),
    'utf8',
  );
  const blocks = [...examples.matchAll(/^```tsx?\n([\s\S]*?)^```$/gm)];
  if (!blocks.length) throw Error('Missing model examples');
  writeFileSync(
    join(dir, 'examples.tsx'),
    blocks.map(block => block[1]).join('\n'),
  );
  copyFileSync(join(dir, 'types.ts'), join(dir, 'types.cts'));
  for (const [name, options] of [
    ['bundler', { module: 'esnext', moduleResolution: 'bundler' }],
    ['node16', { module: 'node16', moduleResolution: 'node16' }],
  ]) {
    writeFileSync(
      join(dir, `tsconfig.${name}.json`),
      JSON.stringify(
        {
          compilerOptions: {
            ...options,
            target: 'es2022',
            jsx: 'react-jsx',
            strict: true,
            noEmit: true,
            skipLibCheck: false,
            types: [],
          },
          files: [
            'examples.tsx',
            'types.ts',
            ...(name === 'node16' ? ['types.cts'] : []),
          ],
        },
        null,
        2,
      ),
    );
  }

  copyFileSync(
    join(root, 'scripts/release/hydrate.mjs'),
    join(dir, 'hydrate.mjs'),
  );
  run('node', ['hydrate.mjs', 'server']);
  run('node', ['--conditions=browser', 'hydrate.mjs', 'client']);
  run('node', ['esm.mjs']);
  run('node', ['cjs.cjs']);
  run('npx', ['tsc', '-p', 'tsconfig.bundler.json']);
  console.log('types (bundler) ok');
  run('npx', ['tsc', '-p', 'tsconfig.node16.json']);
  console.log('types (node16) ok');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
