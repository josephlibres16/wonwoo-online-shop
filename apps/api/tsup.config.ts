import { defineConfig } from 'tsup';

// Bundles the API and everything it imports (including packages/shared) into one
// self-contained file, so the Docker image needs nothing outside apps/api/dist.
export default defineConfig({
  entry: { server: 'src/server.ts', app: 'src/app.ts' },
  format: ['cjs'],
  target: 'node22',
  platform: 'node',
  outDir: 'dist',
  clean: true,
  noExternal: [/.*/],
});
