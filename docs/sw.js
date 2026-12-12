// ChoreSync service worker: offline app shell + web push handling.
const CACHE = "choresync-v16";
const SHELL = [
  "./", "./index.html", "./styles.css", "./app.js", "./config.js", "./vendor/supabase.js",
  "./manifest.webmanifest", "./icon-192.png", "./icon-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Same-origin files only; Supabase calls pass through untouched.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return; // let Supabase calls pass through
  // Network-first so a new deploy shows up on the next open; the cache is only
  // the offline fallback. (Cache-first needed a version bump to ever update.)
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok && e.request.method === "GET") { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request))
  );
});

// A reminder arrives from the Edge Function.
self.addEventListener("push", (e) => {
  let data = { title: "ChoreSync", body: "" };
  try { data = e.data.json(); } catch (_) { if (e.data) data.body = e.data.text(); }
  e.waitUntil(
    self.registration.showNotification(data.title || "ChoreSync", {
      body: data.body || "",
      icon: "./icon-192.png",
      badge: "./icon-192.png",
      tag: data.title,
    })
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    clients.matchAll({ type: "window" }).then((list) => {
      for (const c of list) { if ("focus" in c) return c.focus(); }
      return clients.openWindow("./");
    })
  );
});