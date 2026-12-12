// Shows a waiting screen when the app is opened while the server is unreachable.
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
