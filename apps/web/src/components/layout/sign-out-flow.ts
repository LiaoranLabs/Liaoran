export interface SignOutFlowDeps {
  signOut: () => Promise<unknown>;
  resetPostHog: () => Promise<unknown>;
  clearAccessSession: () => void;
  clearOfflineState: () => Promise<unknown>;
  redirect: () => void;
}

export async function runSignOutFlow({
  signOut,
  resetPostHog,
  clearAccessSession,
  clearOfflineState,
  redirect,
}: SignOutFlowDeps): Promise<void> {
  try {
    await signOut();
  } catch {
    // Local cleanup still needs to run when the server cannot be
    // reached; redirecting to login clears the visible session.
  } finally {
    clearAccessSession();
    await Promise.allSettled([resetPostHog(), clearOfflineState()]);
    redirect();
  }
}
