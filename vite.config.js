import { defineConfig } from 'vite';

// Static game data (art, maps, config) lives in public/ and is served as-is,
// so it can be edited (e.g. in Tiled) without touching the code.
export default defineConfig({
  server: { port: 5173, strictPort: true, host: '127.0.0.1' },
  build: { chunkSizeWarningLimit: 2000 }, // Phaser alone is ~1.2 MB
  test: { environment: 'node', include: ['tests/**/*.test.js'] },
});
