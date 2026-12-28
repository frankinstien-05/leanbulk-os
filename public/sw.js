const CACHE_NAME = 'leanbulk-os-v7';
const STATIC_ASSETS = ['/login', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  // Never intercept or cache Next.js chunks/HMR, RSC payloads, or localhost dev requests
  if (
    url.pathname.startsWith('/_next/') ||
    url.searchParams.has('_rsc') ||
    url.hostname === 'localhost' ||
    url.hostname === '127.0.0.1'
  ) {
    return;
  }

  // Cache-first for PWA icons (0ms repeat load)
  if (url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((res) => {
            if (res.ok) {
              const clone = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(request, clone)).catch(() => {});
            }
            return res;
          })
      )
    );
    return;
  }

  // Network-first for HTML navigations so auth redirects (/login <-> /) stay fresh
  // while guaranteeing offline fallback without ever caching redirects.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok && !res.redirected && res.type === 'basic') {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(request, clone)).catch(() => {});
          }
          return res;
        })
        .catch(() =>
          caches.match(request).then((cached) => cached || caches.match('/login'))
        )
    );
    return;
  }

  // Stale-while-revalidate for static/Next RSC resources
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((res) => {
          if (res.ok && !res.redirected && res.type === 'basic') {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(request, clone)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached || caches.match('/login'));

      return cached || networkFetch;
    })
  );
});

function buildNotificationActions(category) {
  if (category === 'hydration') {
    return [
      { action: 'hydrate_500', title: '+500ml Water' },
      { action: 'snooze', title: 'Snooze 15m' },
    ];
  }
  if (category === 'workout' || category === 'meal' || category === 'sleep') {
    return [
      { action: 'done', title: 'Mark Done' },
      { action: 'snooze', title: 'Snooze 15m' },
    ];
  }
  if (category === 'weigh_in') {
    return [
      { action: 'done', title: 'Mark Done' },
      { action: 'snooze', title: 'Snooze 15m' },
    ];
  }
  return [];
}

async function openOrFocusUrl(targetUrl) {
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of clients) {
    if ('focus' in client) {
      if ('navigate' in client) {
        await Promise.resolve(client.navigate(targetUrl)).catch(() => {});
      }
      return client.focus();
    }
  }
  return self.clients.openWindow(targetUrl);
}

self.addEventListener('push', (event) => {
  let data = {
    title: 'LeanBulk OS',
    body: 'Time for your scheduled athlete check-in.',
    url: '/',
    category: null,
    scheduleId: null,
  };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch {
    if (event.data) data.body = event.data.text();
  }

  const actions = Array.isArray(data.actions)
    ? data.actions
    : buildNotificationActions(data.category);

  const options = {
    body: data.body,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    data: {
      url: data.url || '/',
      category: data.category || null,
      scheduleId: data.scheduleId || null,
    },
    ...(actions.length > 0 ? { actions } : {}),
  };

  event.waitUntil(self.registration.showNotification(data.title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const action = event.action || '';
  const notifData = event.notification.data || {};
  const targetUrl = notifData.url || '/';
  const category = notifData.category || null;
  const scheduleId = notifData.scheduleId || null;

  if (action === 'done' || action === 'hydrate_500' || action === 'snooze') {
    event.waitUntil(
      (async () => {
        try {
          const res = await fetch('/api/push/action', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, category, scheduleId }),
          });
          if (!res.ok) {
            await openOrFocusUrl(targetUrl);
            return;
          }
          const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
          for (const client of clients) {
            client.postMessage({ type: 'lbos-push-action', action, category, scheduleId });
          }
        } catch {
          await openOrFocusUrl(targetUrl);
        }
      })()
    );
    return;
  }

  event.waitUntil(openOrFocusUrl(targetUrl));
});
