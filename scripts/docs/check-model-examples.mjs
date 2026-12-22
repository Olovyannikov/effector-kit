import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
// Resolve Effector, React and the query libraries from the models workspace.
const dir = mkdtempSync(join(root, 'packages/effector-models/.docs-'));

function examples(file, text, firstOnly = false) {
  const blocks = [...text.matchAll(/^```tsx?\n([\s\S]*?)^```$/gm)];
  if (!blocks.length) throw new Error('No TypeScript examples in ' + file);
  return firstOnly ? blocks[0][1] : blocks.map(block => block[1]).join('\n');
}

try {
  for (const locale of ['en', 'ru']) {
    const guide = join(root, 'docs', locale === 'ru' ? 'ru' : '', 'guide');
    for (const name of ['models', 'migration-0-13', 'collections']) {
      const file = join(guide, name + '.md');
      const source = readFileSync(file, 'utf8');
      // These guides build on previous snippets. The collection binding
      // uses the Todos declaration at the beginning of the collection API.
      const code =
        name === 'collections'
          ? ['collection', 'at']
              .map(anchor => {
                const section = source.split('{#' + anchor + '}')[1];
                if (!section) throw new Error('Missing ' + file + '#' + anchor);
                return examples(file, section.split(/^##+ /m)[0], true);
              })
              .join('\n')
          : examples(file, source);
      writeFileSync(join(dir, locale + '-' + name + '.tsx'), code);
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
          '@effector-tools/models/react': ['../lib/react.ts'],
          '@effector-tools/models/legacy': ['../lib/legacy.ts'],
        },
      },
      include: ['*.tsx'],
    }),
  );
  execFileSync('tsc', ['--project', dir, '--noEmit'], {
    cwd: root,
    stdio: 'inherit',
  });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
