import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The public globe, the contributor area (separate, so visitors never download
// it), and two plain pages that work without JavaScript.
export default defineConfig({
  plugins: [react()],
  build: { rolldownOptions: { input: ['index.html', 'contribute.html', 'about.html', 'privacy.html'] } },
})
