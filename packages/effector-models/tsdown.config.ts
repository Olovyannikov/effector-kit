import { defineConfig, type UserConfig } from 'tsdown';
import swc from 'unplugin-swc';

const config: UserConfig = defineConfig({
  entry: {
    index: './lib/index.ts',
    legacy: './lib/legacy.ts',
    react: './lib/view/react/index.ts',
    solid: './lib/view/solid/index.ts',
    vue: './lib/view/vue/index.ts',
  },
  dts: true,
  format: ['esm', 'cjs'],
  deps: {
    neverBundle: [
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
