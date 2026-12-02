import { defineConfig, type ViteUserConfig } from 'vitest/config';

const fromRoot = (path: string): string =>
  decodeURIComponent(new URL(`../../${path}`, import.meta.url).pathname);

const config: ViteUserConfig = defineConfig({
  resolve: {
    // The core package is resolved from sources: nothing has to be built first.
    alias: [
      {
        find: '@olovyannikov/effector-models/react',
        replacement: fromRoot('packages/effector-models/lib/react.ts'),
      },
      {
        find: '@olovyannikov/effector-models',
        replacement: fromRoot('packages/effector-models/lib/index.ts'),
      },
    ],
  },
  test: {
    include: ['./__tests__/*.test.ts', './__tests__/*.test.tsx'],
  },
});

export default config;
