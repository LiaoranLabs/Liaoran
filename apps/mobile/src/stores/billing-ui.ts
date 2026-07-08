// One-shot signal (e.g. from a plan-gated upgrade CTA) to expand the plan
// catalog when the billing screen next mounts. A plain module singleton —
// mobile doesn't use zustand, and the billing screen is pushed fresh, so
// consuming once on mount is enough.
let plansRequested = false;

export function requestBillingPlans(): void {
  plansRequested = true;
}

export function consumeBillingPlans(): boolean {
  if (!plansRequested) return false;
  plansRequested = false;
  return true;
}
