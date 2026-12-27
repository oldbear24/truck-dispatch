import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { tiles } from './tiles.ts';

export default defineConfig({
  plugins: [react(), tiles(process.env.TILES_FILE ?? 'D:/developement/truck-dispatch/data/tiles/region.pmtiles')],
  worker: { format: 'es' },
  build: { chunkSizeWarningLimit: 1500 }, // the map library is one large file
  server: { port: 5175, strictPort: true },
  preview: { port: 5175, strictPort: true },
});
