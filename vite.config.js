import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { recorderSave } from './tools/recorder/save-plugin.js'

export default defineConfig({
  // Relative asset URLs, so the build also works when danisosa.com serves it under /project/klave/.
  base: './',
  plugins: [react(), recorderSave()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.js',
  },
})
