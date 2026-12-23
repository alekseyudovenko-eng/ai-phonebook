// Приложение переехало на уровень выше: снимаем старый service worker, контакты в IndexedDB не трогаем.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => {
  event.waitUntil(caches.delete("ai-phonebook-pwa-v1")
    .then(() => self.registration.unregister())
    .then(() => self.clients.matchAll({ type: "window" }))
    .then(clients => clients.forEach(client => client.navigate(client.url))));
});
