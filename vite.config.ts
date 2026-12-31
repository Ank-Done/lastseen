import { existsSync } from 'node:fs'
import { defineConfig } from 'vitest/config'

// Static build with relative paths, so the site works under a sub-path (GitHub Pages).
// The files the Agentic Web spec asks for (agent-manifest.json, the network, runtime/, bridge/) live in public/
// and are copied as they are. src/agent/published.ts is built to the fixed name agent/actions.js, because the
// runtime loads the site's actions by URL (public/site-actions.js, public/bridge/bridge-actions.js).
const input: Record<string, string> = { 'agent-actions': 'src/agent/published.ts' }
if (existsSync('index.html')) input.main = 'index.html'

export default defineConfig({
  base: './',
  plugins: [{
    // onnxruntime-web brings its wasm along as a build asset (15 MB). The site serves that file from public/see/depth
    // and hands it to the library itself, so the copy would never be fetched: it is left out of the build.
    name: 'no-second-ort-wasm',
    generateBundle(_options, bundle) { for (const name of Object.keys(bundle)) if (/ort-wasm[^/]*\.wasm$/.test(name)) delete bundle[name] },
  }],
  build: {
    outDir: 'dist',
    target: 'es2022',
    sourcemap: true,
    rollupOptions: {
      input,
      // The runtime in public/runtime is loaded at run time by URL, never bundled.
      output: {
        entryFileNames: (chunk) => (chunk.name === 'agent-actions' ? 'agent/actions.js' : 'assets/[name]-[hash].js'),
      },
      preserveEntrySignatures: 'strict',
    },
  },
  test: {
    include: ['src/**/*.test.ts', 'peer-store/**/*.test.ts', 'packages/**/*.test.ts'],
    environment: 'node',
    pool: 'forks',
    maxWorkers: 2,
    testTimeout: 20000,
  },
})
