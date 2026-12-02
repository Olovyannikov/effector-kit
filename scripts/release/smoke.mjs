// Installs the packed `@olovyannikov/effector-models` into an empty project
// and checks what a consumer gets: ESM and CJS entry points and the types
// under both `node16` and `bundler` module resolution.
import { execFileSync } from 'node:child_process';
import {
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
const packageDir = join(root, 'packages/effector-models');
const base = process.env.SMOKE_DIR ?? tmpdir();

mkdirSync(base, { recursive: true });

const dir = mkdtempSync(join(base, 'effector-models-smoke-'));
const run = (command, args, cwd = dir) =>
  execFileSync(command, args, { cwd, stdio: 'inherit' });

try {
  run('pnpm', ['build'], packageDir);
  run('pnpm', ['pack', '--pack-destination', dir], packageDir);

  const tarball = readdirSync(dir).find(name => name.endsWith('.tgz'));

  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'smoke', private: true, type: 'module' }, null, 2),
  );
  run('npm', [
    'install',
    '--no-audit',
    '--no-fund',
    '--loglevel=error',
    `./${tarball}`,
    'effector',
    'effector-react',
    'react',
    '@types/react',
    'typescript',
  ]);

  const scenario = `
const Todos = model({
  name: 'smoke-todos',
  defaults: { title: '', done: false },
  events: { toggled: todo => ({ ...todo, done: !todo.done }) },
});
const Subtasks = model({
  name: 'smoke-subtasks',
  defaults: { todoId: '', title: '' },
});
const subtasks = child({ parent: Todos, model: Subtasks, key: 'todoId' });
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
`;

  writeFileSync(
    join(dir, 'esm.mjs'),
    `import { allSettled, fork } from 'effector';
import { child, model, ref, union } from '@olovyannikov/effector-models';
import * as react from '@olovyannikov/effector-models/react';

if (typeof ref !== 'function' || typeof union !== 'function') {
  throw new Error('relations are not exported');
}
if (typeof react.useInstance !== 'function') {
  throw new Error('react entry is broken');
}
${scenario}
console.log('esm ok');
`,
  );
  writeFileSync(
    join(dir, 'cjs.cjs'),
    `const { allSettled, fork } = require('effector');
const { child, model } = require('@olovyannikov/effector-models');
const react = require('@olovyannikov/effector-models/react');

if (typeof react.useChildren !== 'function') {
  throw new Error('react entry is broken');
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
    `import { child, model, union, type UnionRef } from '@olovyannikov/effector-models';
import {
  useChildren,
  useInstance,
  useUnionInstance,
} from '@olovyannikov/effector-models/react';

const Adults = model({ name: 't-adults', defaults: { passport: '' } });
const Kids = model({
  name: 't-kids',
  defaults: { parentId: null as string | null, age: 5 },
  events: { aged: (kid, age: number) => ({ ...kid, age }) },
});
const kids = child({ parent: Kids, model: Kids, key: 'parentId' });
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
`,
  );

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
          files: ['types.ts'],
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
