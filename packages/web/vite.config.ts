import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// In E2E mode the Playwright webServer sets E2E_WEB_PORT/E2E_API_PORT so the dev
// server and its API proxy follow the (possibly overridden) E2E ports.
const apiProxyTarget = `http://localhost:${process.env.E2E_API_PORT || '3001'}`
const webPort = Number(process.env.E2E_WEB_PORT || 3000)

// The service worker never intercepts the API - not even when the app is
// built against a remote API (VITE_API_BASE_URL, e.g. the production static
// deploy), where the API lives on another origin.
//
// TIR-1796 parity with the deploy tree's hand-written service worker: live
// wait-time responses are NEVER cached. The old NetworkFirst rule for /api/*
// served stale wait times to an offline traveler as if they were current -
// exactly what the deploy tree's worker refuses to do. It also handed API
// POSTs to a GET-only workbox handler, which throws, so a report submitted
// from a controlled page failed. Leaving the API to the network fixes both,
// and keeps the browser smoke's intercepted report submission from ever
// reaching a real API.

export default defineConfig({
  // TIR-469: no `css.transformer` override - the default PostCSS pipeline must
  // run (see postcss.config.js) so Tailwind directives compile into utilities.
  // `build.cssMinify: 'esbuild'` below is unaffected.
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'script',
      manifest: {
        name: 'Flyby',
        short_name: 'Flyby',
        description: 'Airport security checkpoint wait times, reported by travelers',
        theme_color: '#0b72d9',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        icons: [
          // PNG first: Chrome's install prompt needs a raster icon, and the
          // maskable variant is what Android's adaptive launcher crops.
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/icon-192.svg', sizes: '192x192', type: 'image/svg+xml', purpose: 'any' },
          { src: '/icon-512.svg', sizes: '512x512', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
    workbox: {
      globPatterns: ['**/*.{js,css,html,ico,png,svg,webmanifest}'],
      // The deploy tree's hand-written worker calls clients.claim() and
      // skipWaiting(). Without clientsClaim the generated worker stays
      // dormant until the *next* navigation, so a first-time visitor is not
      // under SW control and offline support is missing exactly when a
      // traveler is most likely to lose signal (before the first reload).
      clientsClaim: true,
      skipWaiting: true,
      // The precache carries the app shell; hashed assets are immutable per
      // build. The API is deliberately absent from the runtime cache: live
      // wait times must never be served from a cache.
      runtimeCaching: [
          {
            urlPattern: /\.(?:png|jpg|svg|css|js)$/,
            handler: 'CacheFirst',
            options: { cacheName: 'static-assets' },
          },
        ],
    },
      devOptions: {
        enabled: true,
        type: 'module',
      },
    }),
  ],
  build: {
    cssMinify: 'esbuild',
    rollupOptions: {
      output: {
        manualChunks: (id) => {
          if (id.includes('react') || id.includes('react-dom') || id.includes('react-router-dom')) {
            return 'vendor'
          }
        },
      },
    },
  },
  server: {
    port: webPort,
    strictPort: !!process.env.E2E_WEB_PORT,
    proxy: {
      '/api': apiProxyTarget,
      '/v1': apiProxyTarget,
      '/health': apiProxyTarget,
    },
  },
})
