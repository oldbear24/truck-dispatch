import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { serviceWorker } from './src/phone/plugin.ts';

const server = 'http://localhost:8080';

export default defineConfig({
  plugins: [react(), serviceWorker()],
  worker: { format: 'es' },
  build: { chunkSizeWarningLimit: 1500 }, // the map library is one large file
  server: { proxy: { '/api': { target: server, ws: true }, '/tiles': server } },
});
