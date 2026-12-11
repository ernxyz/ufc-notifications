/* Fight Night Alerts service worker: offline shell + push notifications. */
const VERSION = 'v1'
const SHELL = `shell-${VERSION}`
const RUNTIME = `runtime-${VERSION}`
const SHELL_URLS = ['/', '/manifest.webmanifest', '/favicon.svg', '/icons/icon-192.png', '/icons/badge-96.png']

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_URLS)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== RUNTIME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

const networkFirst = async (request, cacheName, fallbackUrl) => {
  const cache = await caches.open(cacheName)
  try {
    const res = await fetch(request)
    if (res.ok) cache.put(fallbackUrl ?? request, res.clone())
    return res
  } catch {
    const hit = await cache.match(fallbackUrl ?? request)
    if (hit) return hit
    throw new Error('offline')
  }
}

const cacheFirst = async (request) => {
  const hit = await caches.match(request)
  if (hit) return hit
  const res = await fetch(request)
  if (res.ok) (await caches.open(RUNTIME)).put(request, res.clone())
  return res
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)

  // ESPN headshots / flags: cache them, they never change
  if (/espncdn\.com$/.test(url.hostname)) return event.respondWith(cacheFirst(request))
  if (url.origin !== self.location.origin) return

  // App navigations: always try fresh HTML, fall back to the cached shell when offline
  if (request.mode === 'navigate') return event.respondWith(networkFirst(request, SHELL, '/'))
  // Fingerprinted build assets
  if (url.pathname.startsWith('/assets/')) return event.respondWith(cacheFirst(request))
  // Fight card data: fresh when online, last known card when offline
  if (url.pathname.startsWith('/api/events')) return event.respondWith(networkFirst(request, RUNTIME))
})

/* ---------------------------------------------------------------- push --- */

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { title: 'Fight Night Alerts', body: event.data?.text() ?? '' }
  }
  const title = data.title || 'Fight Night Alerts'
  const options = {
    body: data.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    tag: data.tag || 'fight',
    renotify: true,
    vibrate: data.kind === 'live' ? [200, 100, 200, 100, 400] : [150, 80, 150],
    timestamp: Date.now(),
    data: { url: data.url || '/', fightId: data.fightId, kind: data.kind },
  }
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, options),
      // tell open tabs to refresh the card right away
      self.clients.matchAll({ type: 'window' }).then((cs) => cs.forEach((c) => c.postMessage({ type: 'push', data }))),
    ]),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL(event.notification.data?.url || '/', self.location.origin).href
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clients) => {
      const existing = clients.find((c) => new URL(c.url).origin === self.location.origin)
      if (existing) {
        await existing.focus()
        return existing.navigate(target).catch(() => existing.postMessage({ type: 'navigate', url: target }))
      }
      return self.clients.openWindow(target)
    }),
  )
})
