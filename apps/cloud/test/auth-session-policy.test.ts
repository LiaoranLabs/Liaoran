import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  user: [] as Record<string, unknown>[],
  session: [] as Record<string, unknown>[],
  account: [] as Record<string, unknown>[],
  verification: [] as Record<string, unknown>[],
}));

vi.mock("../src/db", () => ({ createGlobalDb: () => ({}) }));
vi.mock("../src/lib/backoffice/admin", () => ({
  assertBetterAuthNewSessionIsEnabled: async () => undefined,
}));
vi.mock("better-auth/adapters/drizzle", async () => {
  const { memoryAdapter } = await import("better-auth/adapters/memory");
  return { drizzleAdapter: () => memoryAdapter(store) };
});

import { createAuth } from "../src/lib/auth-server";

describe("persistent login sessions", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-22T10:00:00Z"));
    store.user.splice(0, store.user.length, {
      id: "user-1",
      kind: "person",
      email: "user@example.com",
      name: "User",
      emailVerified: true,
      createdAt: new Date("2026-10-16T10:00:00Z"),
      updatedAt: new Date("2026-10-16T10:00:00Z"),
    });
    store.session.splice(0, store.session.length, {
      id: "session-1",
      token: "persistent-session-token",
      userId: "user-1",
      expiresAt: new Date("2026-10-23T10:00:00Z"),
      createdAt: new Date("2026-10-16T10:00:00Z"),
      updatedAt: new Date("2026-10-16T10:00:00Z"),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function setupAuth() {
    return createAuth({
      IS_DEV: "0",
      BETTER_AUTH_URL: "http://auth.test",
      BETTER_AUTH_SECRET: "test-persistent-session-secret-at-least-32-chars",
    } as Parameters<typeof createAuth>[0]);
  }

  const headers = new Headers({
    Authorization: "Bearer persistent-session-token",
    Origin: "liaoran://",
  });

  it("extends an existing seven-day session without rotating its stored credential", async () => {
    const auth = await setupAuth();
    const { response: session, headers: responseHeaders } =
      await auth.api.getSession({
        headers,
        returnHeaders: true,
      });

    expect(session?.user.id).toBe("user-1");
    expect(new Date(session!.session.expiresAt).getTime()).toBeGreaterThan(
      Date.now() + 365 * 24 * 60 * 60 * 1000,
    );
    expect(store.session[0].token).toBe("persistent-session-token");
    expect(responseHeaders.get("Set-Cookie")).toMatch(/Max-Age=34560000/);
  });

  it("keeps a renewed login usable after ten months without opening the app", async () => {
    const auth = await setupAuth();
    await auth.api.getSession({ headers });
    vi.setSystemTime(new Date("2027-08-22T10:00:00Z"));

    const session = await auth.api.getSession({ headers });
    expect(session?.user.id).toBe("user-1");
  });

  it("still ends a persistent session when it is revoked", async () => {
    const auth = await setupAuth();
    await auth.api.getSession({ headers });
    await auth.api.revokeSession({
      headers,
      body: { token: "persistent-session-token" },
    });

    expect(await auth.api.getSession({ headers })).toBeNull();
  });
});
