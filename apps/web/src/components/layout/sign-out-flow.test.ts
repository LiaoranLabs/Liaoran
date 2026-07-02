import { describe, expect, it } from "vitest";

import { runSignOutFlow } from "./sign-out-flow";

describe("runSignOutFlow", () => {
  it("starts local cleanup before waiting for remote sign-out", async () => {
    const events: string[] = [];
    let releaseSignOut!: () => void;
    const signOutGate = new Promise<void>((resolve) => {
      releaseSignOut = resolve;
    });

    const run = runSignOutFlow({
      signOut: async () => {
        events.push("sign-out:start");
        await signOutGate;
        events.push("sign-out:done");
      },
      resetPostHog: async () => {
        events.push("posthog:reset");
      },
      clearAccessSession: () => {
        events.push("access:clear");
      },
      clearOfflineState: async () => {
        events.push("offline:clear");
      },
      redirect: () => {
        events.push("redirect");
      },
    });

    await Promise.resolve();
    await Promise.resolve();

    expect(events).toContain("access:clear");
    expect(events).toContain("posthog:reset");
    expect(events).toContain("offline:clear");
    expect(events).not.toContain("redirect");

    releaseSignOut();
    await run;

    expect(events.at(-1)).toBe("redirect");
  });
});
