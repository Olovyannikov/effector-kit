import { defineConfig, type ViteUserConfig } from 'vitest/config';

const config: ViteUserConfig = defineConfig({
  resolve: {
    // Run against the sources of the sibling package, so tests do not depend
    // on a previous build and both packages share one runtime instance.
    alias: {
      '@effector-kit/models': decodeURIComponent(
        new URL('../models/lib/index.ts', import.meta.url).pathname,
      ),
    },
  },
  test: {
    include: ['./__tests__/*.test.tsx'],
  },
});

export default config;
