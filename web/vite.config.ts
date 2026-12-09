import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const app = process.env.APP_URL ?? 'http://localhost:8080';

// `npm run dev:web` serves the UI with hot reload and forwards API calls to the app.
export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: {
    port: 5173,
    proxy: {
      '/api': app,
      '/events': app,
      '/health': app,
      '^/races/[^/]+/results': app,
    },
  },
});
