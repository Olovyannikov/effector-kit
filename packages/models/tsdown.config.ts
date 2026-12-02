import { defineConfig, type UserConfig } from 'tsdown';
import swc from 'unplugin-swc';

const config: UserConfig = defineConfig({
  entry: ['./lib/index.ts'],
  dts: true,
  format: ['esm', 'cjs'],
  deps: {
    neverBundle: ['effector'],
  },
  plugins: [swc.rolldown()],
});

export default config;
