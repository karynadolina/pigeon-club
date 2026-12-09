// Bundles the server and the simulator into dist/. The web UI is built by Vite (npm run build:web).
import { build } from 'esbuild';

const common = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  logLevel: 'info',
};

await Promise.all([
  // Runtime dependencies (fastify, pg, zod) stay in node_modules.
  build({ ...common, entryPoints: ['src/server/main.ts'], outfile: 'dist/server.js', packages: 'external' }),
  // The simulator has no dependencies at all: it only speaks HTTP.
  build({ ...common, entryPoints: ['src/simulator/main.ts'], outfile: 'dist/simulator.js' }),
]);
