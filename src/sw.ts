/// <reference lib="webworker" />
// The service worker, built into dist/sw.js with the list of files to precache (vite.config.ts,
// injectManifest). Everything it does is in this one file on purpose: it used to import a separate
// push-sw.js, and content blockers (uBlock Origin, built into Helium) drop web-push scripts by name.
// With the import blocked, the worker installed without its routes or the Update handler below and
// waited forever, so "New version ready" never went away.
import { CacheableResponsePlugin } from 'workbox-cacheable-response'
import { ExpirationPlugin } from 'workbox-expiration'
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute, type PrecacheEntry } from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { CacheFirst, NetworkFirst } from 'workbox-strategies'

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: (PrecacheEntry | string)[] }

// A new version waits until you tap Update (main.tsx), which sends this.
self.addEventListener('message', (e) => { if (e.data?.type === 'SKIP_WAITING') void self.skipWaiting() })

// The app and its data, for offline use; pages are the cached app, except what server/server.mjs serves itself.
precacheAndRoute(self.__WB_MANIFEST)
cleanupOutdatedCaches()
registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html'), { denylist: [/^\/(login|logout|api|healthz)(\/|$)/] }))

// Style and TileJSON point at the current weekly tile version: use the network when there is one,
// the last copy when offline.
registerRoute(({ url }) => url.hostname === 'tiles.openfreemap.org' && (url.pathname === '/planet' || url.pathname.startsWith('/styles/')),
  new NetworkFirst({ cacheName: 'map-style', networkTimeoutSeconds: 4, plugins: [new ExpirationPlugin({ maxEntries: 20 })] }))

// Tiles, fonts and sprites live under versioned paths and never change: cache first.
registerRoute(({ url }) => url.hostname === 'tiles.openfreemap.org', new CacheFirst({
  cacheName: 'map-tiles',
  plugins: [
    new CacheableResponsePlugin({ statuses: [0, 200] }),
    // Saved areas are the offline map, so a full disk never wipes them. Room for several Save areas
    // (up to 2500 tiles each, MapView.tsx) plus browsing; the quota is the real limit.
    new ExpirationPlugin({ maxEntries: 12000, maxAgeSeconds: 60 * 60 * 24 * 60, purgeOnQuotaError: false }),
    // Tile paths carry the weekly planet version (/planet/20261019_001001_pt/14/...). Keyed without it,
    // a tile saved before the style moved on is still found offline.
    { cacheKeyWillBeUsed: async ({ request }) => request.url.replace(/\/planet\/[^/]+\//, '/planet/') },
  ],
}))

// Photo thumbnails are named by a hash of their source photo and never change. Only real 200s are
// kept, so a login redirect is never cached as a photo.
registerRoute(({ url, sameOrigin }) => sameOrigin && url.pathname.includes('/thumbs/'), new CacheFirst({
  cacheName: 'thumbs',
  plugins: [
    new CacheableResponsePlugin({ statuses: [200] }),
    new ExpirationPlugin({ maxEntries: 1000, maxAgeSeconds: 60 * 60 * 24 * 365, purgeOnQuotaError: true }),
  ],
}))

// Push notifications: server/push.mjs sends { title, body, url, tag }. Every push shows a
// notification: iOS stops delivering to a site whose pushes show nothing.
self.addEventListener('push', (e) => {
  let m: { title?: string; body?: string; url?: string; tag?: string } = {}
  try { m = e.data ? e.data.json() : {} } catch { m = { body: e.data?.text() } }
  e.waitUntil(self.registration.showNotification(m.title || 'Trip', {
    body: m.body || 'The trip plan changed.',
    tag: m.tag || undefined,
    // A newer batch for the same day buzzes again (Chrome throws on renotify without a tag).
    renotify: !!m.tag,
    icon: 'icon-192.png',
    data: { url: m.url || '#/' },
  } as NotificationOptions))
})

// A tap opens the day it is about: in the app already open if there is one, else a new window.
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const scope = self.registration.scope
  const to = new URL(e.notification.data?.url || '#/', scope)
  const url = to.origin === new URL(scope).origin ? to.href : scope // only ever our own pages
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).find((c) => c.url.startsWith(scope))
    if (!open) return self.clients.openWindow(url)
    await open.focus()
    return open.navigate(url).catch(() => self.clients.openWindow(url))
  })())
})
