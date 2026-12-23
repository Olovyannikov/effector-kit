import { defineConfig, type ViteUserConfig } from 'vitest/config';

const config: ViteUserConfig = defineConfig({
  resolve: {
    // Solid's Node entry has no client reactivity.
    alias: [
      {
        find: /^solid-js$/,
        replacement: new URL(
          './node_modules/solid-js/dist/solid.js',
          import.meta.url,
        ).pathname,
      },
    ],
  },
  test: {
    include: ['./__tests__/*.test.ts', './__tests__/*.test.tsx'],
    server: { deps: { inline: [/effector-solid/] } },
  },
});

export default config;
