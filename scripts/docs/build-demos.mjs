// Builds every example from `apps/` into `docs/public/demos/<app>`, so the
// documentation site can embed the running applications.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const appsDir = join(root, 'apps');
const outDir = join(root, 'docs/public/demos');
// Must match `base` in docs/.vitepress/config.mts.
const docsBase = process.env.DOCS_BASE ?? '/effector-kit/';

rmSync(outDir, { recursive: true, force: true });

const apps = readdirSync(appsDir).filter(name =>
  existsSync(join(appsDir, name, 'vite.config.ts')),
);

for (const app of apps) {
  console.log(`\n▸ ${app}`);

  execFileSync(
    'pnpm',
    [
      'exec',
      'vite',
      'build',
      '--base',
      `${docsBase}demos/${app}/`,
      '--outDir',
      join(outDir, app),
      '--emptyOutDir',
    ],
    { cwd: join(appsDir, app), stdio: 'inherit' },
  );
}

console.log(`\nBuilt ${apps.length} demos into docs/public/demos`);
