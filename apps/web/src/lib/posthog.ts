import type { PostHog } from "posthog-js";

const POSTHOG_KEY = "REDACTED_POSTHOG_PROJECT_TOKEN";
const POSTHOG_HOST = "https://phevent.liaoran.com";

// Disabled in dev — checked at RUNTIME, not build time, so a prod
// bundle served by `wrangler dev` against localhost still skips init.
// Override with localStorage.setItem("liaoran:posthog", "1") if you
// ever need to verify wiring against the real backend from a dev host.
function isPostHogDisabled() {
  if (typeof window === "undefined") return true;
  if (window.localStorage?.getItem("liaoran:posthog") === "1") return false;
  const host = window.location.hostname;
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host.endsWith(".localhost") ||
    // wrangler dev's docker-internal alias
    host === "host.docker.internal"
  );
}

let posthogPromise: Promise<PostHog> | null = null;

function loadPostHog() {
  if (isPostHogDisabled()) return Promise.resolve(null);
  posthogPromise ??= import("posthog-js")
    .then((module) => {
      const posthog = module.default;
      posthog.init(POSTHOG_KEY, {
        api_host: POSTHOG_HOST,
        autocapture: true,
        capture_pageview: true,
        capture_pageleave: true,
        persistence: "localStorage",
      });
      return posthog;
    })
    .catch((error) => {
      posthogPromise = null;
      throw error;
    });

  return posthogPromise;
}

export function initPostHog() {
  const start = () => void loadPostHog();

  if ("requestIdleCallback" in window) {
    window.requestIdleCallback(start, { timeout: 3000 });
    return;
  }

  window.setTimeout(start, 0);
}

export async function identifyPostHogUser(userId: string, properties: { name?: string | null }) {
  const posthog = await loadPostHog();
  posthog?.identify(userId, properties);
}

export async function resetPostHog() {
  const posthog = await loadPostHog();
  posthog?.reset();
}
