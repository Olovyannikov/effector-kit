import { defineConfig, type ViteUserConfig } from 'vitest/config';

const fromRoot = (path: string): string =>
  decodeURIComponent(new URL(`../../${path}`, import.meta.url).pathname);

const config: ViteUserConfig = defineConfig({
  resolve: {
    // The core package is resolved from sources: nothing has to be built first.
    alias: [
      {
        find: '@effector-tools/models/vue',
        replacement: fromRoot('packages/effector-models/lib/vue.ts'),
      },
      {
        find: '@effector-tools/models/solid',
        replacement: fromRoot('packages/effector-models/lib/solid.ts'),
      },
      {
        // Для Node у Solid серверная сборка без реактивности; тестам нужна клиентская.
        find: /^solid-js$/,
        replacement: fromRoot(
          'packages/effector-forms/node_modules/solid-js/dist/solid.js',
        ),
      },
      {
        find: '@effector-tools/models/react',
        replacement: fromRoot('packages/effector-models/lib/react.ts'),
      },
      {
        find: '@effector-tools/models',
        replacement: fromRoot('packages/effector-models/lib/index.ts'),
      },
    ],
  },
  test: {
    include: ['./__tests__/*.test.ts', './__tests__/*.test.tsx'],
    server: { deps: { inline: [/effector-solid/] } },
  },
});

export default config;
