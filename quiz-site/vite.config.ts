import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://127.0.0.1:3210' } },
  build: { target: ['chrome105', 'safari16'], outDir: 'dist', chunkSizeWarningLimit: 1200 },
});
