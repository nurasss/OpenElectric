import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm'] },
  build: { target: 'es2023', chunkSizeWarningLimit: 1500 },
  server: { port: 5180, strictPort: true, proxy: { '/v1': 'http://127.0.0.1:8180' } },
  preview: { port: 5181, strictPort: true },
  test: { include: ['tests/*.test.ts'] },
});
