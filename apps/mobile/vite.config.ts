import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: {
    // Android 系统 WebView 版本参差（可能 < Chrome 120），使用 pdf.js legacy 构建
    alias: [{ find: /^pdfjs-dist$/, replacement: 'pdfjs-dist/legacy/build/pdf.mjs' }],
  },
  build: { outDir: 'dist', emptyOutDir: true, target: ['chrome100', 'safari16'], chunkSizeWarningLimit: 4000 },
  server: { port: 5190, host: true },
});
