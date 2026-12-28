import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

export default defineConfig({
  root: 'preview',
  plugins: [react(), viteSingleFile()],
  build: { outDir: '../dist-preview', emptyOutDir: true, target: 'es2023' },
})
