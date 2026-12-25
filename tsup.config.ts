import { defineConfig, type Options } from 'tsup';

// Both entries must load one copy of the class registry, or `cx` cannot
// resolve a class of one against a class of the other. So it is built as
// its own file, and `index` and `core` import it instead of bundling it.
function sharedRegistry(): NonNullable<Options['esbuildPlugins']>[number] {
  return {
    name: 'shared-registry',
    setup(build) {
      const esm = build.initialOptions.format === 'esm';
      build.onResolve({ filter: /classRegistry\.js$/ }, () => ({
        path: esm ? './classRegistry.mjs' : './classRegistry.js',
        external: true,
      }));
    },
  };
}

const modern = (entry: string, target: string): Options[] => [
  { entry: [entry], format: 'cjs', target, outDir: 'dist', sourcemap: true },
  {
    entry: [entry],
    format: 'esm',
    target,
    outDir: 'dist/esm',
    outExtension: () => ({ js: '.mjs' }),
    sourcemap: true,
  },
];

export default defineConfig([
  {
    // The full package: ES5, as in 1.0.
    entry: ['src/index.ts'],
    format: ['cjs', 'esm'],
    target: 'es5',
    legacyOutput: true,
    sourcemap: true,
    dts: true,
    esbuildPlugins: [sharedRegistry()],
  },
  ...modern('src/classRegistry.ts', 'es5'),
  ...modern('src/core.ts', 'es2020').map((config) => ({
    ...config,
    esbuildPlugins: [sharedRegistry()],
    ...(config.format === 'cjs' ? { dts: true } : {}),
  })),
]);
