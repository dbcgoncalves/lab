// Keeps the whole page on the iPhone, so it opens with no signal.
// Change VERSION with every release: the new files are fetched together,
// and used from the next time the page opens.
const VERSION = '3';
const FILES = ['./', 'app.js', 'style.css', 'engine.py', 'icon.png', 'vendor/sql-wasm.js',
  'vendor/sql-wasm.wasm', 'vendor/pyodide.js', 'vendor/pyodide.asm.js', 'vendor/pyodide.asm.wasm',
  'vendor/python_stdlib.zip', 'vendor/pyodide-lock.json'];
self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open('lab-' + VERSION);
  await c.addAll(FILES.map(f => new Request(f, {cache: 'no-cache'})));
  await self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('lab-') && k !== 'lab-' + VERSION) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open('lab-' + VERSION);
    return (await c.match(e.request, {ignoreSearch: true})) ||
      (e.request.mode === 'navigate' && await c.match('./')) || fetch(e.request);
  })());
});
