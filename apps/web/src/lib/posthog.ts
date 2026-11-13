import type { PostHog } from "posthog-js";

const POSTHOG_KEY = import.meta.env.VITE_POSTHOG_KEY?.trim() ?? "";
const POSTHOG_HOST = import.meta.env.VITE_POSTHOG_HOST?.trim() ?? "";

function isPostHogDisabled() {
  if (typeof window === "undefined" || !POSTHOG_KEY || !POSTHOG_HOST) return true;
  if (window.localStorage?.getItem("liaoran:posthog") === "1") return false;
  const host = window.location.hostname;
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host.endsWith(".localhost") ||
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

  setTimeout(start, 0);
}

export async function identifyPostHogUser(
  userId: string,
  properties: { name?: string | null },
) {
  const posthog = await loadPostHog();
  posthog?.identify(userId, properties);
}

export async function resetPostHog() {
  const posthog = await loadPostHog();
  posthog?.reset();
}
