import { defineConfig } from 'vite';

// During local development the Cloudflare Worker (wrangler dev on :8787) serves /api/*.
// If it is not running, Vite returns 502 and the client falls back to its local leaderboard.
export default defineConfig({
  // GitHub Pages serves the game from /<repo>/, so the workflow sets PAGES_BASE.
  base: process.env.PAGES_BASE || '/',
  server: {
    host: '0.0.0.0',
    port: 3000,
    proxy: {
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: true },
    },
  },
  build: {
    target: 'es2020',
    sourcemap: false,
  },
});
