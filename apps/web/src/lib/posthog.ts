import type { PostHog } from "posthog-js";

const POSTHOG_KEY = "REDACTED_POSTHOG_PROJECT_TOKEN";
const POSTHOG_HOST = "https://phevent.liaoran.com";

// Disabled in dev — Vite's import.meta.env.DEV is true under `vite dev`
// and false in the production bundle. Keeps autocapture / pageview
// noise out of the prod project while iterating locally.
const POSTHOG_DISABLED = import.meta.env.DEV;

let posthogPromise: Promise<PostHog> | null = null;

function loadPostHog() {
  if (POSTHOG_DISABLED) return Promise.resolve(null);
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
