// Shows push notifications, and a waiting screen when the app is opened while the server is unreachable.
// Nothing is cached, so a deploy can never be hidden behind an old copy.
const NAVIGATION_TIMEOUT_MS = 10_000;

const PAGE = `<!doctype html>
<html lang="en">
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Modelboard</title>
<style>
  body { margin: 0; min-height: 100dvh; display: flex; align-items: center; justify-content: center;
    background: #17181b; color: #9a9ca3; font: 0.9375rem system-ui, sans-serif; }
</style>
<p role="status">Waiting for connection…</p>
<script>
  let checking = false;
  const check = async () => {
    if (checking) return;
    checking = true;
    try {
      const response = await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (response.ok) location.reload();
    } catch {
      // Still unreachable.
    }
    checking = false;
  };
  setInterval(check, 3000);
  addEventListener('online', check);
  document.addEventListener('visibilitychange', check);
</script>
</html>`;

const waiting = () =>
  new Response(PAGE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });

self.addEventListener('install', () => {
  void self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(
    fetch(event.request, { signal: AbortSignal.timeout(NAVIGATION_TIMEOUT_MS) }).then(
      // The reverse proxy answers with these while the server is down.
      (response) => ([502, 503, 504].includes(response.status) ? waiting() : response),
      waiting,
    ),
  );
});

// A push carries { title, body, tag, url }. The tag makes a newer notification for the same task
// replace the older one.
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    // Show the generic notification below.
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Modelboard', {
      body: data.body || '',
      tag: data.tag,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: { url: typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/' },
    }),
  );
});

// Focus an open window and send it to the task; open one when there is none.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if (new URL(client.url).origin !== self.location.origin) continue;
        await client.focus();
        if ('navigate' in client) await client.navigate(target).catch(() => undefined);
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});
