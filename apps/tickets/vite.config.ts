import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const fromRoot = (path: string) =>
  decodeURIComponent(new URL(`../../${path}`, import.meta.url).pathname);

export default defineConfig({
  plugins: [react()],
  resolve: {
    // Resolve the packages from sources: no build is needed to run the app.
    alias: [
      {
        find: '@effector-tools/forms/react',
        replacement: fromRoot('packages/effector-forms/lib/react.ts'),
      },
      {
        find: '@effector-tools/forms',
        replacement: fromRoot('packages/effector-forms/lib/index.ts'),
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
    environment: 'jsdom',
    include: ['./src/**/*.test.{ts,tsx}'],
  },
});
