import { defineConfig } from 'vite';

export default defineConfig({
  build: { chunkSizeWarningLimit: 1000 }, // three.js is one large file
  server: { port: 5174, strictPort: true },
  preview: { port: 5174, strictPort: true },
});
