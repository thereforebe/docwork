import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  resolve: {alias: {'@rhwp/editor': fileURLToPath(new URL('./vendor/rhwp-editor/index.js', import.meta.url))}},
});
