import { defineConfig, type UserConfig } from 'tsdown';
import swc from 'unplugin-swc';

const config: UserConfig = defineConfig({
  entry: {
    index: './lib/index.ts',
    react: './lib/react.ts',
    solid: './lib/solid.ts',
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
    ],
  },
  plugins: [swc.rolldown()],
});

export default config;
