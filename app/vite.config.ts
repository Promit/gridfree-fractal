import { defineConfig, loadEnv } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

/** Presets backed by a dump in src/lib/data/fixtures: one left out of VITE_PRESETS is not bundled at all. */
const FIXTURE_PRESETS = ['gift', 'killing', 'snapshot', 'fm3'];

// /api is proxied to the local ForgeFX server, so the browser only ever talks to this origin.
// `--mode pages` builds the hosted demo (see .env.pages): offline only, with relative asset paths so it
// works from any subfolder, such as a GitHub Pages project site.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const only = env.VITE_PRESETS?.split(',').map((s) => s.trim()).filter(Boolean);
  const has = (id: string) => !only?.length || only.includes(id);
  return {
    plugins: [svelte()],
    base: mode === 'pages' ? './' : '/',
    define: {
      __PRESETS__: JSON.stringify(only?.length ? only : null),
      ...Object.fromEntries(FIXTURE_PRESETS.map((id) => [`__WITH_${id.toUpperCase()}__`, JSON.stringify(has(id))]))
    },
    server: {
      port: 5180,
      strictPort: true,
      proxy: {
        '/api': { target: 'http://127.0.0.1:5056', changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, '') }
      }
    },
    test: { include: ['src/**/*.test.ts'] }
  };
});
