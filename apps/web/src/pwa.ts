import { toast } from "sonner";

/**
 * Registers the hand-rolled app-shell service worker (public/sw.js).
 * Production only — the dev server proxies /api and /ws and serves
 * unhashed modules, which a SW would cache incorrectly. The SW uses
 * skipWaiting/clients.claim, so after an update is installed a reload
 * picks up the new shell; we surface that as a toast.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD) return;
  if (!("serviceWorker" in navigator)) return;

  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js")
      .then((registration) => {
        registration.addEventListener("updatefound", () => {
          const worker = registration.installing;
          if (!worker) return;
          worker.addEventListener("statechange", () => {
            if (
              worker.state === "activated" &&
              navigator.serviceWorker.controller
            ) {
              toast.info("A new version is available.", {
                action: {
                  label: "Reload",
                  onClick: () => window.location.reload(),
                },
                duration: 10_000,
              });
            }
          });
        });
      })
      .catch(() => {
        // Registration failure leaves the app online-only — fine.
      });
  });
}
