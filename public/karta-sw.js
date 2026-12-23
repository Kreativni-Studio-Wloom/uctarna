/* Service worker věrnostních karet: karta se ukáže i bez internetu, přijímá upozornění. */
const PAGES = 'karty-stranky-v1';
const FILES = 'karty-soubory-v1';
const CARD = /\/(karta|odmeny|historie|moje-karty)\/?$/;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith('karty-') && n !== PAGES && n !== FILES).map((n) => caches.delete(n)))).then(() => self.clients.claim()));
});

const key = (url) => { const u = new URL(url); return u.origin + u.pathname; };
async function savePage(url) {
  const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'text/html' } });
  if (r.ok && !r.redirected) await (await caches.open(PAGES)).put(key(url), r);
}
async function page(request) {
  const cache = await caches.open(PAGES);
  const isCard = CARD.test(new URL(request.url).pathname);
  const net = fetch(request).then((r) => { if (isCard && r.ok && !r.redirected) cache.put(key(request.url), r.clone()); return r; });
  if (!isCard) return net.catch(async () => (await cache.keys()).length ? offline(cache) : Response.error());
  // Na slabém signálu nečekáme: po 3 s ukážeme uloženou kartu.
  const saved = await cache.match(key(request.url));
  if (!saved) return net.catch(() => offline(cache));
  return Promise.race([net, new Promise((res) => setTimeout(() => res(saved.clone()), 3000))]).catch(() => saved);
}
async function offline(cache) {
  const list = await cache.keys();
  const links = list.filter((r) => /\/karta$/.test(r.url)).map((r) => `<p><a href="${r.url}">${decodeURIComponent(new URL(r.url).pathname.split('/').slice(-2)[0])}</a></p>`).join('');
  return new Response(`<!doctype html><html lang="cs"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Bez připojení</title><body style="font:18px/1.5 system-ui;padding:32px;background:#E9EDF8;color:#121A3A"><h1>Jste bez připojení</h1><p>Uložené karty fungují dál:</p>${links || '<p>Zatím žádnou uloženou nemáte.</p>'}`, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}
async function file(request) {
  const cache = await caches.open(FILES);
  const hit = await cache.match(request);
  if (hit) return hit;
  const r = await fetch(request);
  if (r.ok) cache.put(request, r.clone());
  return r;
}
self.addEventListener('fetch', (e) => {
  const { request } = e;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') return e.respondWith(page(request));
  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/fonts/loyalty/') || url.pathname.startsWith('/api/loyalty/asset/')) e.respondWith(file(request));
});
self.addEventListener('message', (e) => {
  if (e.data?.type === 'save' && typeof e.data.url === 'string' && new URL(e.data.url).origin === self.location.origin) e.waitUntil(savePage(e.data.url).catch(() => undefined));
  // Odhlášení nebo smazání účtu: v telefonu nezůstane nic osobního.
  if (e.data?.type === 'forget') e.waitUntil(caches.delete(PAGES));
});
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { d = { body: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Věrnostní karta', { body: d.body || '', icon: d.icon, tag: d.tag, data: { url: d.url || '/moje-karty' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const base = new URL(self.registration.scope).pathname.replace(/\/$/, '');
  const url = new URL(base + e.notification.data.url, self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((w) => { const open = w.find((c) => c.url.startsWith(url)); return open ? open.focus() : self.clients.openWindow(url); }));
});
