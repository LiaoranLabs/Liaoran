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
  clearAccessSession();
  const localCleanup = Promise.allSettled([
    resetPostHog(),
    clearOfflineState(),
  ]);
  try {
    await signOut();
  } catch {
  } finally {
    await localCleanup;
    redirect();
  }
}
