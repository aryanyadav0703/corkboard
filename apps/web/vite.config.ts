import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

// dev: proxy /api to the Fastify server (cookies stay same-origin, no CORS).
// prod: `vite build` writes apps/web/dist which the API serves statically.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3000' },
  },
});
