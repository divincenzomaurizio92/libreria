/* Libreria: solo avvisi. Questo file non tiene copie dell'app: le pagine arrivano sempre dalla rete, come prima. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { /* avviso senza testo */ }
  e.waitUntil(self.registration.showNotification(d.titolo || 'Libreria', {
    body: d.testo || '', tag: d.tipo || 'libreria', renotify: true, lang: 'it',
    icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', data: { vai: d.vai || '' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const vai = String((e.notification.data && e.notification.data.vai) || '');
  const url = new URL('./' + (vai.startsWith('#') ? vai : ''), self.registration.scope).href;
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter((c) => c.url.startsWith(self.registration.scope) && !c.url.includes('share.html'));
    if (open.length) { const c = await open[0].focus(); c.postMessage({ vai }); return; }
    await self.clients.openWindow(url);
  })());
});
