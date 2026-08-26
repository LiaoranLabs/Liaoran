



let plansRequested = false;

export function requestBillingPlans(): void {
  plansRequested = true;
}

export function consumeBillingPlans(): boolean {
  if (!plansRequested) return false;
  plansRequested = false;
  return true;
}
