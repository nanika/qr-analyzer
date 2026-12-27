import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  base: '/qr-analyzer/',
  plugins: [react()],
  worker: {
    format: 'es',
  },
})
