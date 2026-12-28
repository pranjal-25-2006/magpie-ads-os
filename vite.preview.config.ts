import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  root: 'preview',
  base: './',
  plugins: [react()],
  build: {
    outDir: '../dist-preview', emptyOutDir: true, target: 'es2023', modulePreload: false,
    rollupOptions: { output: { entryFileNames: 'app.js', chunkFileNames: '[name].js', assetFileNames: '[name][extname]' } },
  },
})
