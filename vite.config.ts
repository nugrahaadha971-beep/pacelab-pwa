import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const PROD_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

export default defineConfig({
  // Relatif: berfungsi di subpath GitHub Pages tanpa mengganti nama repositori
  base: './',
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (/\/node_modules\/(react|react-dom)\//.test(id)) {
            return 'vendor-react';
          }
          if (id.includes('/node_modules/dexie/')) {
            return 'vendor-dexie';
          }
          if (id.includes('/node_modules/lucide-react/')) {
            return 'vendor-icons';
          }
          if (id.includes('/node_modules/recharts/')) {
            return 'vendor-charts';
          }
        },
      },
    },
  },
  server: {
    host: process.env.VITE_DEV_HOST || '0.0.0.0',
    port: 3000,
    allowedHosts: process.env.VITE_DEV_ALLOWED_HOSTS
      ? process.env.VITE_DEV_ALLOWED_HOSTS.split(',').map((h) => h.trim()).filter(Boolean)
      : true,
  },
  plugins: [
    react(),
    {
      name: 'laju-prod-csp',
      apply: 'build',
      transformIndexHtml(html) {
        return {
          html,
          tags: [
            {
              tag: 'meta',
              attrs: {
                'http-equiv': 'Content-Security-Policy',
                content: PROD_CSP,
              },
              injectTo: 'head-prepend',
            },
          ],
        };
      },
    },
    VitePWA({
      disable: process.env.CAPACITOR_BUILD === 'true',
      registerType: 'prompt',
      includeAssets: [
        'icon.png',
        'apple-touch-icon.png',
        'pwa-192x192.png',
        'pwa-512x512.png',
        'pwa-maskable-512x512.png',
      ],
      manifest: false, // memakai public/manifest.webmanifest
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,json,webmanifest,woff2}'],
        cleanupOutdatedCaches: true,
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
      },
      devOptions: {
        enabled: true,
        type: 'module',
      },
    }),
  ],
});
