import react from '@vitejs/plugin-react';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

const fromRoot = (path: string) =>
  decodeURIComponent(new URL(`../../${path}`, import.meta.url).pathname);

export default defineConfig({
  plugins: [react(), vue()],
  build: {
    rollupOptions: {
      // One page per view: `/` is React, `/vue/` is Vue.
      input: ['index.html', 'vue/index.html'],
    },
  },
  resolve: {
    // Resolve the package from sources: no build is needed to run the app.
    alias: [
      {
        find: '@effector-tools/models/react',
        replacement: fromRoot(
          'packages/effector-models/lib/view/react/index.ts',
        ),
      },
      {
        find: '@effector-tools/models/vue',
        replacement: fromRoot('packages/effector-models/lib/view/vue/index.ts'),
      },
      {
        find: '@effector-tools/models',
        replacement: fromRoot('packages/effector-models/lib/index.ts'),
      },
    ],
  },
  test: {
    environment: 'jsdom',
    include: ['./src/**/*.test.{ts,tsx}'],
  },
});
