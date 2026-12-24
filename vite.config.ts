import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Two pages: the public globe, and the contributor area (kept separate so
// visitors never download it).
export default defineConfig({
  plugins: [react()],
  build: { rolldownOptions: { input: ['index.html', 'contribute.html'] } },
})
