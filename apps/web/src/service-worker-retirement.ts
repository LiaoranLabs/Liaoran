// One retired PWA install per browser is enough — remember a completed
// sweep so this doesn't poll registrations + caches on every load forever.
const RETIREMENT_DONE_KEY = "liaoran-sw-retired";

function hasRetired(): boolean {
  try {
    return localStorage.getItem(RETIREMENT_DONE_KEY) === "1";
  } catch {
    return false;
  }
}

function markRetired(): void {
  try {
    localStorage.setItem(RETIREMENT_DONE_KEY, "1");
  } catch {
    /* storage unavailable — sweep again next load */
  }
}

export async function retireServiceWorkers(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  if (hasRetired()) return;

  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.all(
    registrations.map((registration) => registration.unregister()),
  );

  if ("caches" in window) {
    const cacheNames = await window.caches.keys();
    await Promise.all(
      cacheNames.map((cacheName) => window.caches.delete(cacheName)),
    );
  }

  markRetired();
}
