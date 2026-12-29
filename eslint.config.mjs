// Effector rules and model import restrictions. Oxlint checks style and correctness.
//
// The tools live in `tools/lint` with TypeScript 5.9: the type-aware rules need the
// compiler API, which TypeScript 7 used by the rest of the repository does not have.
import { createRequire } from 'node:module';

const require = createRequire(
  new URL('./tools/lint/package.json', import.meta.url),
);
const tseslint = require('typescript-eslint');
const effector = require('eslint-plugin-effector');

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/__tests__/**',
      '**/*.test.ts',
      '**/*.test.tsx',
      '**/*.config.ts',
      'docs/**',
      'scripts/**',
      'tools/**',
    ],
  },
  {
    files: ['packages/*/lib/**/*.ts', 'apps/*/src/**/*.{ts,tsx}'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { effector },
    rules: {
      ...effector.configs.recommended.rules,
      ...effector.configs.scope.rules,
      ...effector.configs.react.rules,
      // `instance(key)` reads the units `add` created for the key. Only a key that came
      // from `fork({ values })` gets its units on the first read — once per process,
      // cached, not on every render.
      // lifetimeStore reads an existing store from the model registry.
      'effector/no-units-spawn-in-render': [
        'error',
        { detectCustomFactories: { allowlist: ['instance', 'lifetimeStore'] } },
      ],
    },
  },
  {
    files: ['apps/*/src/model/**/*.{ts,tsx}'],
    rules: {
      'effector/no-watch': 'error',
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'effector',
              importNames: ['createWatch'],
              message: 'Use sample with an effect for model logic.',
            },
          ],
        },
      ],
    },
  },
);
