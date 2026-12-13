import { resolve } from 'node:path';
import tailwind from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import type { Plugin } from 'vite';

const root = import.meta.dirname;
const shared = { '@shared': resolve(root, 'src/shared') };

// A strict Content-Security-Policy for the packaged page (dev mode needs Vite's inline scripts).
const csp = (): Plugin => ({
  name: 'knock-csp',
  apply: 'build',
  transformIndexHtml: (html) =>
    html.replace(
      '<head>',
      `<head>\n    <meta http-equiv="Content-Security-Policy" content="default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'" />`,
    ),
});

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: shared },
    build: {
      outDir: 'out/main',
      rollupOptions: { input: { index: resolve(root, 'src/main/index.ts') }, output: { format: 'es', entryFileNames: '[name].js' } },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: shared },
    build: {
      outDir: 'out/preload',
      rollupOptions: { input: { index: resolve(root, 'src/preload/index.ts') }, output: { format: 'cjs', entryFileNames: '[name].cjs' } },
    },
  },
  renderer: {
    root: resolve(root, 'src/renderer'),
    plugins: [react(), tailwind(), csp()],
    resolve: { alias: { '@': resolve(root, 'src/renderer'), ...shared } },
    server: { port: 5181, strictPort: true },
    base: './',
    build: { outDir: resolve(root, 'out/renderer'), emptyOutDir: true, rollupOptions: { input: resolve(root, 'src/renderer/index.html') } },
  },
});
