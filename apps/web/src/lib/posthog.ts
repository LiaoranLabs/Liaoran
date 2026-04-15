import posthog from "posthog-js";

const POSTHOG_KEY = "REDACTED_POSTHOG_PROJECT_TOKEN";
const POSTHOG_HOST = "https://phevent.liaoran.com";

export function initPostHog() {
  posthog.init(POSTHOG_KEY, {
    api_host: POSTHOG_HOST,
    autocapture: true,
    capture_pageview: true,
    capture_pageleave: true,
    persistence: "localStorage",
  });
}

export { posthog };
