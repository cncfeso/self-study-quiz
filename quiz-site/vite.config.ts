import { defineConfig } from 'vite';
export default defineConfig({
  plugins: [],
  // PDF.js also imports the worker module directly when native workers are unavailable.
  worker: {
    format: 'es',
    plugins: () => [
      {
        name: 'preserve-pdf-worker-exports',
        options(input) {
          return { ...input, preserveEntrySignatures: 'strict' };
        },
      },
    ],
  },
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:3210',
      '/pdf-cmaps/': 'http://127.0.0.1:3210',
    },
  },
  build: { target: ['chrome105', 'safari16'], outDir: 'dist', chunkSizeWarningLimit: 1200 },
});
