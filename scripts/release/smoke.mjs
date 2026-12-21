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

  // Both tarballs are installed together: the forms package depends on the
  // version of the core that may not be on npm yet.
  const tarballs = readdirSync(dir)
    .filter(name => name.endsWith('.tgz'))
    .map(name => `./${name}`);

  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'smoke', private: true, type: 'module' }, null, 2),
  );
  run('npm', [
    'install',
    '--no-audit',
    '--no-fund',
    '--loglevel=error',
    ...tarballs,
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
  ]);

  const scenario = `
{
  const Jobs = model(({ created }) => {
    const edit = createEvent();
    const runFx = createEffect(n => n * 2);
    const value = createStore(0).on([created, edit], (_, n) => n);
    return { value, edit, edited: edit.map(n => n), runFx };
  }, { name: 'smoke-jobs' });
  const job = Jobs.instances.at('j');
  const scope = fork();
  let edited;
  createWatch({ unit: Jobs.edited, scope, fn: data => (edited = data) });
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

  const Pings = legacyModel(() => ({ ping: createEvent() }), { name: 'smoke-pings' });
  let pinged;
  createWatch({ unit: Pings.emitted.ping, scope, fn: call => (pinged = call.id) });
  await allSettled(Pings.create, { scope, params: 'p' });
  await allSettled(Pings.events.ping, { scope, params: { id: 'p' } });
  if (pinged !== 'p') throw new Error('legacy entry is broken');
}
const Todos = collection({
  name: 'smoke-todos',
  defaults: { title: '', done: false },
  events: { toggled: todo => ({ ...todo, done: !todo.done }) },
});
const Subtasks = collection({
  name: 'smoke-subtasks',
  defaults: { todoId: '', title: '' },
});
const subtasks = child({ parent: Todos, children: Subtasks, key: 'todoId' });
const scope = fork();

await allSettled(Todos.create, { scope, params: { id: 'a' } });
await allSettled(Subtasks.create, {
  scope,
  params: { id: 'a1', data: { todoId: 'a' } },
});
await allSettled(Todos.events.toggled, { scope, params: { id: 'a' } });

if (scope.getState(Todos.$instances).a.done !== true) {
  throw new Error('instance event was not applied');
}
if (scope.getState(subtasks.$idsByParent).a.join() !== 'a1') {
  throw new Error('child index is wrong');
}

await allSettled(Todos.delete, { scope, params: 'a' });

if (Object.keys(scope.getState(Subtasks.$instances)).length !== 0) {
  throw new Error('children were not deleted with the parent');
}

const order = form({
  name: 'smoke-order',
  initial: { customer: '' },
  validate: { customer: required() },
  lists: { items: { initial: { title: '' } } },
});
let submitted;

createWatch({ unit: order.submitted, scope, fn: payload => (submitted = payload) });
await allSettled(order.submit, { scope, params: {} });

if (scope.getState(order.model.$instances).default.errors.customer !== 'Required') {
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
import { child, collection, model, ref, spawn, union } from '@effector-tools/models';
import { model as legacyModel } from '@effector-tools/models/legacy';
import * as react from '@effector-tools/models/react';
import { createElement } from 'react';
import { Provider } from 'effector-react';
import { renderToString } from 'react-dom/server';
import * as solid from '@effector-tools/models/solid';
import { form, required } from '@effector-tools/forms';
import * as formsReact from '@effector-tools/forms/react';
import * as formsSolid from '@effector-tools/forms/solid';
import * as vue from '@effector-tools/models/vue';
import * as formsVue from '@effector-tools/forms/vue';

if (typeof vue.useCollection !== 'function') {
  throw new Error('vue entry is broken');
}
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
if (typeof react.useInstance !== 'function') {
  throw new Error('react entry is broken');
}
if (typeof solid.useCollection !== 'function') {
  throw new Error('solid entry is broken');
}
if (
  [react, solid, vue].some(entry => typeof entry.useModel !== 'function')
) {
  throw new Error('useModel is not exported');
}
${scenario}
console.log('esm ok');
`,
  );
  writeFileSync(
    join(dir, 'cjs.cjs'),
    `const { allSettled, createEffect, createEvent, createStore, createWatch, fork, serialize } = require('effector');
const { child, collection, model, spawn } = require('@effector-tools/models');
const { model: legacyModel } = require('@effector-tools/models/legacy');
const react = require('@effector-tools/models/react');
const { createElement } = require('react');
const { Provider } = require('effector-react');
const { renderToString } = require('react-dom/server');
const { form, required } = require('@effector-tools/forms');
const formsReact = require('@effector-tools/forms/react');

if (typeof require('@effector-tools/models/vue').useCollection !== 'function') {
  throw new Error('vue entry is broken');
}
if (typeof require('@effector-tools/forms/vue').useForm !== 'function') {
  throw new Error('forms vue entry is broken');
}

if (typeof require('@effector-tools/forms/solid').useForm !== 'function') {
  throw new Error('forms solid entry is broken');
}

if (typeof formsReact.useForm !== 'function') {
  throw new Error('forms react entry is broken');
}

if (typeof react.useChildren !== 'function') {
  throw new Error('react entry is broken');
}
if (typeof require('@effector-tools/models/solid').useCollection !== 'function') {
  throw new Error('solid entry is broken');
}

(async () => {${scenario}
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
  collection,
  union,
  model, spawn, type Context,
  type UnionRef,
} from '@effector-tools/models';
import { form, required } from '@effector-tools/forms';
import { useField, useListField } from '@effector-tools/forms/react';

import { createEffect, createEvent, createStore, type Effect } from 'effector';
import { model as legacyModel } from '@effector-tools/models/legacy';
import { useModel } from '@effector-tools/models/react';
import { useModel as useSolidModel } from '@effector-tools/models/solid';
import { useModel as useVueModel } from '@effector-tools/models/vue';

const Jobs = model(({ created }: Context<number>) => ({
  value: createStore(0).on(created, (_, n) => n),
  edit: createEvent<number>(),
  runFx: createEffect((n: number) => String(n)),
}));
Jobs.instances.create({ id: 'a', payload: 1 });
Jobs.instances.at('a').edit(2);
const Projects = model(() => ({
  clear: createEvent(),
  Tasks: model(() => ({ reset: createEvent() })),
}));
const project = Projects.instances.at('p');
project.clear();
project.Tasks.instances.create({ id: 't' });
project.Tasks.instances.at('t').reset();
// @ts-expect-error inline parameterless commands must retain void
project.clear('unexpected');
// @ts-expect-error a numeric payload is required
Jobs.edit({ id: 'a', payload: '2' });
const runFx: Effect<number, string, unknown> = spawn(Jobs.runFx);
// @ts-expect-error spawn takes a local effect, not a model and a handler
spawn(Jobs, () => undefined);
legacyModel(() => ({ done: createEvent() }), { name: 'old' }).create('a');
export function useJobChecks() {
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

export function useFormChecks() {
  const urgent: boolean = useField(order, 'urgent').value;
  const qty: number = useListField(order, 'items', 'r1', 'qty').value;

  // @ts-expect-error there is no such field
  useField(order, 'missing');
  // @ts-expect-error the value of \`urgent\` is a boolean
  order.change({ field: 'urgent', value: 'yes' });

  return { urgent, qty };
}
import {
  useChildren,
  useInstance,
  useUnionInstance,
} from '@effector-tools/models/react';

const Adults = collection({ name: 't-adults', defaults: { passport: '' } });
const Kids = collection({
  name: 't-kids',
  defaults: { parentId: null as string | null, age: 5 },
  events: { aged: (kid, age: number) => ({ ...kid, age }) },
});
const kids = child({ parent: Kids, children: Kids, key: 'parentId' });
const passengers = union({ adult: Adults, kid: Kids });

export const passenger: UnionRef<typeof passengers.models> = {
  kind: 'kid',
  id: 'k1',
};

export function useChecks() {
  const kid = useInstance(Kids, 'k1');
  const age: number | undefined = kid?.age;
  const total: number = useChildren(kids, 'k1', children => children.length);
  const instance = useUnionInstance(passengers, passenger);
  const passport: string | undefined =
    instance?.kind === 'adult' ? instance.state.passport : undefined;

  // @ts-expect-error the payload of \`aged\` is a number
  Kids.events.aged({ id: 'k1', payload: 'five' });

  return { age, total, passport };
}
import { useCollection as useSolidCollection } from '@effector-tools/models/solid';
import { useField as useSolidField } from '@effector-tools/forms/solid';

import { useCollection as useVueCollection } from '@effector-tools/models/vue';
import { useField as useVueField } from '@effector-tools/forms/vue';

export function vueChecks() {
  const kid = useVueCollection(Kids, () => 'k1');
  const age: number | undefined = kid.state?.age;
  const instance = useVueCollection(passengers, passenger).value;
  const passport: string | undefined =
    instance?.kind === 'adult' ? instance.state.passport : undefined;
  const urgent: boolean = useVueField(order, 'urgent', () => 'one').value;

  // @ts-expect-error there is no such field
  useVueField(order, 'missing');

  return { age, passport, urgent };
}

export function solidFormChecks() {
  const urgent: boolean = useSolidField(order, 'urgent', () => 'one').value;

  // @ts-expect-error there is no such field
  useSolidField(order, 'missing');

  return urgent;
}

export function solidChecks() {
  const kid = useSolidCollection(Kids, () => 'k1');
  const age: number | undefined = kid.state?.age;
  const instance = useSolidCollection(passengers, passenger)();
  const passport: string | undefined =
    instance?.kind === 'adult' ? instance.state.passport : undefined;

  return { age, passport };
}
`,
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
            strict: true,
            noEmit: true,
            skipLibCheck: false,
            types: [],
          },
          files: name === 'node16' ? ['types.ts', 'types.cts'] : ['types.ts'],
        },
        null,
        2,
      ),
    );
  }

  run('node', ['esm.mjs']);
  run('node', ['cjs.cjs']);
  run('npx', ['tsc', '-p', 'tsconfig.bundler.json']);
  console.log('types (bundler) ok');
  run('npx', ['tsc', '-p', 'tsconfig.node16.json']);
  console.log('types (node16) ok');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
