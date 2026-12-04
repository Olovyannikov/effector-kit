import { defineConfig, type UserConfig } from 'tsdown';
import swc from 'unplugin-swc';

const config: UserConfig = defineConfig({
  entry: {
    index: './lib/index.ts',
    react: './lib/react.ts',
    solid: './lib/solid.ts',
    vue: './lib/vue.ts',
  },
  dts: true,
  format: ['esm', 'cjs'],
  deps: {
    neverBundle: [
      '@effector-tools/models',
      '@effector-tools/models/react',
      '@effector-tools/models/solid',
      '@effector-tools/models/vue',
      'effector',
      'effector-react',
      'effector-solid',
      'react',
      'react/jsx-runtime',
      'solid-js',
      'effector-vue',
      'effector-vue/composition',
      'vue',
    ],
  },
  plugins: [swc.rolldown()],
});

export default config;
