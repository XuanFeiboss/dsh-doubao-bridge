import { defineConfig } from 'tsup'

export default defineConfig([
  {
    entry: { index: 'src/index.ts' },
    outDir: 'lib',
    format: ['esm'],
    target: 'node22',
    platform: 'node',
    dts: true,
    splitting: false,
    sourcemap: true,
    clean: true,
    external: [/^@deepseek-ai\//],
  },
  {
    entry: { client: 'src/client/index.tsx' },
    outDir: 'lib',
    format: ['cjs'],
    outExtension: () => ({ js: '.js' }),
    target: 'es2022',
    platform: 'browser',
    dts: true,
    splitting: false,
    sourcemap: true,
    clean: false,
    external: [/^@deepseek-ai\//, 'react', 'react-dom', 'react/jsx-runtime', 'react-dom/client'],
    banner: {
      js: 'window.__ModuleLoader__.load({id:`dsh-doubao-bridge`,factory:require=>{var module={exports:{}};var exports=module.exports;Object.defineProperty(exports,Symbol.toStringTag,{value:`Module`});',
    },
    footer: {
      js: 'return module.exports}})',
    },
  },
])
