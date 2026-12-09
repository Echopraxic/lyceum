import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// In development, Vite serves the app on 5173 and forwards /api to the Lyceum
// server. The server only accepts its own origin, so the proxy presents it.
// The service worker is only built for production (npm start, e2e).
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'prompt',
      injectRegister: false,
      manifest: {
        name: 'Lyceum',
        short_name: 'Lyceum',
        description: 'Your courses, readings and tests, on this computer and your phone.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#FBF9F4',
        theme_color: '#2F5D50',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      injectManifest: {
        // Everything the app needs offline: code, the PDF worker, styles, icons and the
        // woff2 fonts (KaTeX and the text fonts). Workbox skips files over the limit silently,
        // so the limit is well above the largest file; a test checks the list.
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff2,webmanifest}'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
      },
      devOptions: { enabled: false },
    }),
  ],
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
