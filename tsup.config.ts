import { defineConfig } from 'tsup'

export default defineConfig({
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
})
