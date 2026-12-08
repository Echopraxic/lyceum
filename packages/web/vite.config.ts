import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// In development, Vite serves the app on 5173 and forwards /api to the Lyceum
// server. The server only accepts its own origin, so the proxy presents it.
export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: true, chunkSizeWarningLimit: 1500 },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8420',
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on('proxyReq', (req) => {
            if (req.getHeader('origin')) req.setHeader('origin', 'http://localhost:8420');
          });
        },
      },
    },
  },
});
