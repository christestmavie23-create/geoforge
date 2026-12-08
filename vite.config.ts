import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // MapLibre pèse à lui seul ~1 Mo minifié : avertissement relevé en conséquence.
  build: { chunkSizeWarningLimit: 1600 },
  test: { environment: 'node' },
})
