/// <reference lib="webworker" />
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<string | { url: string; revision: string | null }>;
};

// Precache the build output injected by vite-plugin-pwa. Each entry carries
// a per-file content revision, so editing a non-fingerprinted file
// (index.html, logo.svg, manifest.webmanifest, fonts) busts its cache
// correctly — the old filename-only version hash silently missed those.
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

// SPA navigations serve the precached shell. /api, /ws and /agents are
// denied the shell so they hit the network: offline task data comes from
// the local SQLite DB (not HTTP caching), and caching authenticated
// responses in the SW would be a cross-account leak.
//
// The sqlite-wasm worker scripts are excluded from the precache manifest
// (vite.config injectManifest globIgnores), so they load from the network
// with their exact `?vfs=opfs` URL — a precached, query-less response would
// strip that arg and break OPFS init.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL("/index.html"), {
    denylist: [/^\/api(?:\/|$)/, /^\/ws/, /^\/agents(?:\/|$)/],
  }),
);

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", () => self.clients.claim());
