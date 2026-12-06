import { defineConfig, loadEnv } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Presets backed by a dump in src/lib/data/fixtures: one left out of VITE_PRESETS is not bundled at all. */
const FIXTURE_PRESETS = ['gift', 'killing', 'snapshot', 'fm3'];

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
/** ForgeFX's browser build ("Browser Direct"), from the vendored clone once it is built (`npm run build` in
 *  vendor/ForgeFX/server, after vendor/forgefx-midi). Without it the app builds without Browser Direct. */
const FORGEFX_RUNTIME = here('../vendor/ForgeFX/server/dist/runtime/index.js');

// /api is proxied to the local ForgeFX server, so the browser only ever talks to this origin.
// `--mode pages` builds the hosted demo (see .env.pages): offline presets, plus Browser Direct when the
// runtime is there, with relative asset paths so it works from any subfolder, such as a GitHub Pages
// project site.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const only = env.VITE_PRESETS?.split(',').map((s) => s.trim()).filter(Boolean);
  const has = (id: string) => !only?.length || only.includes(id);
  const direct = existsSync(FORGEFX_RUNTIME);
  return {
    plugins: [svelte()],
    base: mode === 'pages' ? './' : '/',
    define: {
      __PRESETS__: JSON.stringify(only?.length ? only : null),
      __WITH_DIRECT__: JSON.stringify(direct),
      // ForgeFX reads a few development switches from Node's process.env (unset in the browser). The build
      // replaces it already; this makes the dev server do the same.
      'process.env': '{}',
      ...Object.fromEntries(FIXTURE_PRESETS.map((id) => [`__WITH_${id.toUpperCase()}__`, JSON.stringify(has(id))]))
    },
    resolve: {
      alias: {
        'forgefx-server/runtime': direct ? FORGEFX_RUNTIME : here('src/lib/device/stubs/no-runtime.ts'),
        // a Node-only lazy import deep in forgefx-midi that the browser never reaches
        serialport: here('src/lib/device/stubs/serialport.ts')
      }
    },
    // In development, the runtime is pre-bundled into one file, as an npm package would be, rather than
    // served a module at a time from vendor/. Content blockers refuse some of those modules by name
    // (forgefx-midi's dist/cache/fingerprint.js), which broke Browser Direct, and one file loads faster too.
    optimizeDeps: direct ? { include: ['forgefx-server/runtime'] } : undefined,
    server: {
      port: 5180,
      strictPort: true,
      // the runtime and its codec are served from the vendored clones, outside this folder
      fs: { allow: [here('.'), here('../vendor')] },
      proxy: {
        '/api': { target: 'http://127.0.0.1:5056', changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, '') }
      }
    },
    test: { include: ['src/**/*.test.ts'] }
  };
});
