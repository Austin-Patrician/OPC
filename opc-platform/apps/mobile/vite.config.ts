import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@mobile': resolve(import.meta.dirname, 'src'),
    },
  },
  build: {
    outDir: 'dist',
    target: 'es2022',
    minify: true,
    sourcemap: false,
  },
  server: {
    port: 5178,
    strictPort: false,
  },
});
