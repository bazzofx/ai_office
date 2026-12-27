import { defineConfig } from 'vite';
import { agentRosterPlugin } from './server/agents/roster.js';

// Static game data (art, maps, character config) lives in public/ and is served
// as-is, so it can be edited (e.g. in Tiled) without touching the code.
// The office roster (/config/agents.json) is built from agents/*/agent.json.
export default defineConfig({
  plugins: [agentRosterPlugin()],
  server: {
    port: 5173, strictPort: true, host: '127.0.0.1',
    // The agent server (npm run server) runs the agents; the office talks to it here.
    proxy: {
      '/ws': { target: 'ws://127.0.0.1:8787', ws: true },
      '/api': { target: 'http://127.0.0.1:8787' },
    },
  },
  build: { chunkSizeWarningLimit: 2000 }, // Phaser alone is ~1.2 MB
  test: { environment: 'node', include: ['tests/**/*.test.js'] },
});
