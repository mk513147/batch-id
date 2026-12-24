import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    // The browser only ever talks to one origin, so the API needs no CORS headers.
    proxy: { '/api': 'http://127.0.0.1:3001' },
  },
});
