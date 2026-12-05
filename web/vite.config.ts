import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The API and tiles come from the local FastAPI server (archa serve) on port 8000.
export default defineConfig({
  base: '/',
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8000',
      '/tiles': 'http://127.0.0.1:8000',
    },
  },
})
