/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { fileURLToPath } from 'node:url'

const PREVIEW = process.env.VITE_PREVIEW === '1'

export default defineConfig({
  // A preview build runs from any folder (relative paths, no service worker). The real site uses '/'.
  base: PREVIEW ? './' : '/',
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({ selfDestroying: true,
      disable: PREVIEW,
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['brand/*.svg', 'images/*', 'icons/apple-touch-icon.png', 'favicon.svg', 'fonts/*.woff2'],
      manifest: {
        id: '/',
        name: 'PickleHub',
        short_name: 'PickleHub',
        description: 'Run open play for your pickleball club: queue, fair matchups, live scores and rankings.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#F4F6F1',
        theme_color: '#2A6410',
        categories: ['sports', 'productivity'],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [
          { name: 'Play', url: '/play', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
          { name: 'Rankings', url: '/rankings', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webp,woff2,ico,wasm}'],
        // The 3D court is a big download that only the welcome and check-in screens use, so it is fetched on first use, not at install.
        globIgnores: ['**/three-*.js'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api/, /^\/auth/, /^\/narrow-test/],
        cleanupOutdatedCaches: true,
        // API replies are never cached by the service worker: club data always comes fresh from the server.
        runtimeCaching: [{ urlPattern: /\/assets\/three-[\w-]+\.js$/, handler: 'CacheFirst', options: { cacheName: 'picklehub-3d', expiration: { maxEntries: 4 } } }],
      },
      devOptions: { enabled: false },
    }),
  ],
  build: {
    target: 'es2022', chunkSizeWarningLimit: 900, outDir: PREVIEW ? 'dist-preview' : 'dist',
    rollupOptions: { output: { manualChunks: (id: string) => (id.includes('/node_modules/three/') ? 'three' : undefined) } },
  },
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts', 'tests/unit/**/*.test.tsx'],
  },
})
