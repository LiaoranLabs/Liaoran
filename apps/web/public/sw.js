/*
 * Liaoran service worker — offline app-shell only.
 *
 * Strategy:
 *  - Navigations: network-first with the cached shell (/index.html) as
 *    the offline fallback, so a cold start works in airplane mode.
 *  - Same-origin static assets (hashed JS/CSS, fonts, images):
 *    cache-on-fetch with stale-while-revalidate. Vite fingerprints
 *    asset URLs, so serving a stale copy is impossible — a new build
 *    references new URLs.
 *  - /api, /ws and /agents are NEVER intercepted: task data offline
 *    comes from the IndexedDB query-cache snapshot, not HTTP caching,
 *    and caching authenticated responses in the SW would be a
 *    cross-account leak.
 *
 * Bump CACHE_VERSION to invalidate old shells on deploy.
 */

const CACHE_VERSION = "v1";
const CACHE_NAME = `liaoran-shell-${CACHE_VERSION}`;
const SHELL_URL = "/index.html";

const ASSET_DESTINATIONS = new Set([
  "script",
  "style",
  "font",
  "image",
  "manifest",
]);

function isBypassedPath(url) {
  return (
    url.pathname.startsWith("/api/") ||
    url.pathname === "/api" ||
    url.pathname.startsWith("/ws") ||
    url.pathname.startsWith("/agents/")
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll([SHELL_URL, "/manifest.webmanifest"]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("liaoran-shell-") && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function networkFirstShell(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response.ok) {
      cache.put(SHELL_URL, response.clone());
    }
    return response;
  } catch {
    const cached = await cache.match(SHELL_URL);
    if (cached) return cached;
    throw new Error("offline and no cached shell");
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  const refresh = fetch(request)
    .then((response) => {
      if (response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => undefined);
  if (cached) {
    return cached;
  }
  const fresh = await refresh;
  if (fresh) return fresh;
  throw new Error("offline and not cached");
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isBypassedPath(url)) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirstShell(request));
    return;
  }

  if (ASSET_DESTINATIONS.has(request.destination)) {
    event.respondWith(staleWhileRevalidate(request));
  }
});
