import { describe, expect, it, vi } from "vitest";

import { runSignOutFlow } from "./sign-out-flow";

describe("runSignOutFlow", () => {
  it("clears local offline state and redirects even when server sign-out fails", async () => {
    const signOut = vi.fn(async () => {
      throw new Error("network down");
    });
    const resetPostHog = vi.fn(async () => {});
    const clearOfflineState = vi.fn(async () => {});
    const redirect = vi.fn();

    await runSignOutFlow({
      signOut,
      resetPostHog,
      clearOfflineState,
      redirect,
    });

    expect(signOut).toHaveBeenCalledOnce();
    expect(resetPostHog).toHaveBeenCalledOnce();
    expect(clearOfflineState).toHaveBeenCalledOnce();
    expect(redirect).toHaveBeenCalledOnce();
  });
});
