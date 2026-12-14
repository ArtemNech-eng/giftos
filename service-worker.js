// Installation shell only: never intercept requests or cache personal/admin data.
// Offline support is intentionally not advertised or provided.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
