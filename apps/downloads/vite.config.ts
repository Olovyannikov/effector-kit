import babel from '@rolldown/plugin-babel';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const fromRoot = (path: string) =>
  decodeURIComponent(new URL(`../../${path}`, import.meta.url).pathname);

export default defineConfig({
  plugins: [
    react(),
    // The Effector plugin: sids for the units of the app, and `withFactory` around
    // every `model(...)` call, so the stores inside a description get sids too and
    // the state of every instance is serialized without a hand-written sid.
    babel({
      include: [/apps\/downloads\/src\/.+\.tsx?$/],
      plugins: [
        ['effector/babel-plugin', { factories: ['@effector-tools/models'] }],
      ],
    }),
  ],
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
