import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
// Resolve Effector, React and the query libraries from the models workspace.
const dir = mkdtempSync(join(root, 'packages/effector-models/.docs-'));

function examples(file, text) {
  const blocks = [...text.matchAll(/^```tsx?\n([\s\S]*?)^```$/gm)];
  if (!blocks.length) throw new Error('No TypeScript examples in ' + file);
  return blocks.map(block => block[1]).join('\n');
}

/**
 * Blocks with a file name in the title import each other, so each one becomes a
 * file. A component keeps only its `<script setup>`: TypeScript resolves
 * `./Note.vue` to `Note.vue.ts`, and the template is not checked.
 */
function writeFiles(folder, text) {
  const blocks = text.matchAll(/^```(ts|vue) \[(.+)\]\n([\s\S]*?)^```$/gm);
  for (const [, language, name, code] of blocks) {
    mkdirSync(folder, { recursive: true });
    if (language === 'ts') {
      writeFileSync(join(folder, name), code);
      continue;
    }
    const script = code.match(/<script setup lang="ts">([\s\S]*?)<\/script>/);
    if (!script) throw new Error('No TypeScript in the script of ' + name);
    writeFileSync(
      join(folder, name + '.ts'),
      script[1] + "\nexport default {} as import('vue').Component;\n",
    );
  }
}

try {
  const target = join(root, 'docs/adr/0002/examples.md');
  writeFileSync(
    join(dir, 'target.tsx'),
    examples(target, readFileSync(target, 'utf8')),
  );
  for (const locale of ['en', 'ru']) {
    const guide = join(root, 'docs', locale === 'ru' ? 'ru' : '', 'guide');
    for (const name of [
      'models',
      'why-models',
      'api',
      'migration-0-13',
      'collections',
      'lenses',
      'todo-tutorial',
      'recipes',
      'from-effector-kit',
    ]) {
      const file = join(guide, name + '.md');
      const source = readFileSync(file, 'utf8');
      const code = examples(file, source);
      writeFileSync(join(dir, locale + '-' + name + '.tsx'), code);
      writeFiles(join(dir, locale + '-' + name), source);
    }
  }

  writeFileSync(
    join(dir, 'tsconfig.json'),
    JSON.stringify({
      extends: '../tsconfig.json',
      compilerOptions: {
        isolatedDeclarations: false,
        paths: {
          '@effector-tools/models': ['../lib/index.ts'],
          '@effector-tools/models/react': ['../lib/view/react/index.ts'],
          '@effector-tools/models/solid': ['../lib/view/solid/index.ts'],
          '@effector-tools/models/vue': ['../lib/view/vue/index.ts'],
          '@effector-tools/models/legacy': ['../lib/legacy.ts'],
        },
      },
      include: ['*.tsx', '*/*.ts'],
    }),
  );
  execFileSync('tsc', ['--project', dir, '--noEmit'], {
    cwd: root,
    stdio: 'inherit',
  });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
