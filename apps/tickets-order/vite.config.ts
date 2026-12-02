import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const fromRoot = (path: string) =>
  decodeURIComponent(new URL(`../../${path}`, import.meta.url).pathname);

export default defineConfig({
  plugins: [react()],
  resolve: {
    // Resolve the kit from sources: no package build is needed to run an app,
    // and both packages share one runtime instance.
    alias: {
      '@effector-kit/models': fromRoot('packages/models/lib/index.ts'),
      '@effector-kit/react': fromRoot('packages/react/lib/index.ts'),
    },
  },
  test: {
    environment: 'jsdom',
    include: ['./src/**/*.test.{ts,tsx}'],
  },
});
