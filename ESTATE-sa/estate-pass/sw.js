/* App-shell cache only. This does not verify visitors offline. */
const CACHE = "estate-pass-shell-v22";
const SHELL = [
  "./index.html",
  "./css/tokens.css",
  "./css/app.css",
  "./css/motion.css",
  "./js/config.js",
  "./js/hooks.js",
  "./js/ui.js",
  "./js/app.js",
  "./js/motion.js",
  "./qrcode.min.js",
  "./jsqr.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/apple-touch-icon.png",
  "./icons/icon-512.png",
  "./icons/maskable-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (/supabase|\/rest\/|\/auth\//.test(url.href)) return;
  const path = url.pathname;
  const shell = SHELL.some((item) => path.endsWith(item.replace("./", "")));
  if (!shell) return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
