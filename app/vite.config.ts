import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

// /api is proxied to the local ForgeFX server, so the browser only ever talks to this origin.
export default defineConfig({
  plugins: [svelte()],
  server: {
    port: 5180,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:5056', changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, '') }
    }
  },
  test: { include: ['src/**/*.test.ts'] }
});
