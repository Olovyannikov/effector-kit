import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const fromRoot = (path: string) =>
  decodeURIComponent(new URL(`../../${path}`, import.meta.url).pathname);

export default defineConfig({
  plugins: [react(), tailwindcss()],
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
