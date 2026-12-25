// Replaces upstream's service worker, whose file list does not match its build, so that it never installs.
// scripts/build.py puts VERSION and FILES, the files of the app, in front of this.
const CACHE = `liftosaur-${VERSION}`;

self.addEventListener("install", (event) => {
  // No skipWaiting: an open app still loads chunks of its own version.
  const files = FILES.map((file) => new Request(file, { cache: "reload" }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(files)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate") {
    if (url.pathname === "/app/") event.respondWith(openApp(request));
  } else if (/\.\w+$/.test(url.pathname)) {
    event.respondWith(cached(request));
  }
});

/** The network comes first, so that an expired Access session leads to the login. */
async function openApp(request) {
  const app = await caches.match("/app/");
  const network = fetch(request);
  if (!app) return network;
  // Do not wait for a bad connection.
  const timeout = new Promise((resolve) => setTimeout(resolve, 3000, app));
  return Promise.race([network.catch(() => app), timeout]);
}

async function cached(request) {
  const hit = await caches.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.status === 200 && response.type === "basic") {
    const cache = await caches.open(CACHE);
    await cache.put(request, response.clone());
  }
  return response;
}
