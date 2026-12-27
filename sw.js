"use strict";
// Кешируется только оболочка приложения; ответы Supabase сюда не попадают.
const CACHE = "ai-phonebook-app-v9";
const SHELL = ["./", "./styles.css", "./app.js", "./core.js", "./web.js", "./api.js", "./store.js", "./photos.js", "./config.js", "./manifest.webmanifest", "./icon.svg"];
self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL.map(path => new Request(path, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(key => key.startsWith("ai-phonebook-") && key !== CACHE).map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});
// Сначала сеть, чтобы обновления приходили сразу; без сети — кеш.
// no-cache: браузер сверяет каждый файл с сервером, иначе после обновления смешались бы старые и новые модули.
self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  const path = "." + url.pathname.slice(new URL("./", self.location).pathname.length - 1);
  if (event.request.method !== "GET" || url.origin !== self.location.origin || !SHELL.includes(path)) return;
  event.respondWith(fetch(event.request, { cache: "no-cache" }).then(response => {
    if (response.ok) {
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE).then(cache => cache.put(path, copy)));
    }
    return response;
  }).catch(() => caches.match(path)));
});
