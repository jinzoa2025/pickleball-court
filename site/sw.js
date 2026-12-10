const CACHE = 'picklehub-v2'
const FILES = ['/', '/index.html', '/style.css', '/app.js', '/model.js', '/cloud.js', '/manifest.webmanifest', '/court.webp', '/icon-192.png', '/icon-512.png']
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)))
})
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('picklehub-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()))
})
self.addEventListener('fetch', event => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return
  if (request.mode !== 'navigate' && !FILES.includes(url.pathname)) return
  event.respondWith(fetch(request).then(async response => {
    if (response.ok) {
      const cache = await caches.open(CACHE)
      await cache.put(request.mode === 'navigate' ? '/' : request, response.clone())
    }
    return response
  }).catch(async () => (await caches.match(request.mode === 'navigate' ? '/' : request)) || Response.error()))
})
