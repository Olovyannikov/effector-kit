import { defineConfig, type UserConfig } from 'tsdown';
import swc from 'unplugin-swc';

const config: UserConfig = defineConfig({
  entry: { index: './lib/index.ts', react: './lib/react.ts' },
  dts: true,
  format: ['esm', 'cjs'],
  deps: {
    neverBundle: ['effector', 'effector-react', 'react', 'react/jsx-runtime'],
  },
  plugins: [swc.rolldown()],
});

export default config;
