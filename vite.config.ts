import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * GitHub Pages serves this as a project page at /route-planner/, not at the
 * domain root. Without a matching `base`, the built HTML asks for
 * /assets/index.js — which resolves to the root of ajanistewart.github.io and
 * 404s, leaving a blank page.
 *
 * Dev stays at localhost:5174/ for convenience, while build and preview both use
 * the real base so `npm run preview` reproduces the deployed URL exactly.
 *
 * `isPreview` is required here: Vite reports `command === 'serve'` for the
 * preview server as well as the dev server, so testing `command` alone would
 * silently serve the preview at the root and hide any base-path breakage.
 */
const BASE_PATH = '/route-planner/';

export default defineConfig(({ command, isPreview }) => ({
  base: command === 'build' || isPreview ? BASE_PATH : '/',
  plugins: [react()],
  server: { port: 5174, strictPort: true },
}));
