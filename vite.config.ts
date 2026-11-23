import preact from '@preact/preset-vite'
import { configDefaults } from 'vitest/config'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { readTrip, TRIP_DIR } from './trip-dir.mjs'

// The app is built around one trip folder (trip-dir.mjs); its name and description come from that trip.
const trip = readTrip('trip.json')

export default defineConfig({
  base: './', // relative paths so the build works on any host or subpath
  resolve: { alias: { '@trip': TRIP_DIR } },
  plugins: [
    preact(),
    { name: 'trip-html', transformIndexHtml: (html: string) => html.replaceAll('%TRIP_NAME%', trip.name).replaceAll('%TRIP_DESCRIPTION%', trip.description) },
    VitePWA({
      registerType: 'prompt', // never reload mid-use; the app shows an Update button instead
      // Our own service worker (src/sw.ts), one file with the precache list put in: nothing it needs
      // is a separate script a content blocker could drop.
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts', // built as sw.js, the same URL as before, so installed apps update in place
      useCredentials: true, // manifest request carries the session cookie
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: `Trip: ${trip.title}`,
        short_name: 'Trip',
        description: trip.description,
        theme_color: '#0b0c0e',
        background_color: '#0b0c0e',
        display: 'standalone',
        start_url: './',
        scope: './',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      // Routes, offline map caching and push notifications are in src/sw.ts.
      injectManifest: {
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff2}', 'assets/*.json'], // the rail networks (lib/rail.ts), so trains route offline
        globIgnores: ['**/node_modules/**', 'thumbs/**'], // an earlier trip's photos load and cache as you view them
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024, // MapLibre chunk is over the 2 MB default
        rollupFormat: 'iife', // a classic script, registered as before (no module service worker)
      },
    }),
  ],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
    // MapLibre (about 1 MB) in a chunk of its own, named by its content, so an app or data update
    // doesn't make every phone download it again.
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'maplibre', test: /[\\/]node_modules[\\/]maplibre-gl[\\/]/ }] } } },
  },
  // Pre-bundling moves MapLibre away from its worker file; serve it as-is in dev.
  optimizeDeps: { exclude: ['maplibre-gl'] },
  // Agent worktrees under .claude/ are other checkouts of this repo: never test them from here.
  // The planner tests run every day of the example trip several times over: slow on a busy CI machine.
  test: { exclude: [...configDefaults.exclude, '.claude/**'], testTimeout: 20000 },
})
