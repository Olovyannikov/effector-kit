import { defineConfig, type ViteUserConfig } from 'vitest/config';

const config: ViteUserConfig = defineConfig({
  resolve: {
    alias: {
      // Для Node у Solid серверная сборка без реактивности; тестам нужна клиентская.
      'solid-js': new URL(
        './node_modules/solid-js/dist/solid.js',
        import.meta.url,
      ).pathname,
    },
  },
  test: {
    include: ['./__tests__/*.test.ts', './__tests__/*.test.tsx'],
    // Тесты на освобождение юнитов вызывают сборщик мусора.
    execArgv: ['--expose-gc'],
    server: { deps: { inline: [/effector-solid/] } },
  },
});

export default config;
