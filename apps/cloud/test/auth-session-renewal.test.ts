import { beforeEach, describe, expect, it, vi } from "vitest";

const getSession = vi.hoisted(() => vi.fn());

vi.mock("../src/lib/auth-server", () => ({
  createAuth: async () => ({ api: { getSession } }),
  MOBILE_WEB_ORIGIN: "https://m.liaoran.com",
  SOCIAL_AUTH_PROVIDERS: [],
}));
vi.mock("../src/db", () => ({
  getTenantDb: async () => ({
    sqlTransaction: async (callback: () => Promise<void>) => callback(),
  }),
}));
vi.mock("../src/lib/provision", () => ({
  ensureLoginProvisioned: async () => undefined,
}));
vi.mock("../src/lib/user-activity", () => ({
  touchUserUpdatedAt: async () => true,
}));
vi.mock("../src/lib/backoffice/admin", () => ({
  parseAdminEmailAllowlist: () => new Set(),
}));
vi.mock("../src/services/user-language-preference", () => ({
  userLanguagePreferenceFromHeaders: () => null,
  setUserLanguagePreference: async () => undefined,
}));
vi.mock("../src/services/user-timezone-preference", () => ({
  userTimezoneFromHeaders: () => null,
  setUserTimezonePreference: async () => undefined,
}));

import { authRouter, getSetCookieHeaders } from "../src/routes/auth";

describe("access-token session renewal cookies", () => {
  beforeEach(() => {
    getSession.mockReset();
  });

  function refreshAccessToken() {
    return authRouter.request(
      "https://liaoran.com/api/auth/access-token",
      {
        method: "POST",
        headers: { Cookie: "better-auth.session_token=session-1" },
      },
      {
        BETTER_AUTH_SECRET: "test-secret-for-session-renewal",
        IS_DEV: "1",
        UserData: {
          idFromName: (id: string) => id,
          get: () => ({ touchUserActivity: async () => undefined }),
        },
      } as unknown as Env,
      {
        waitUntil: vi.fn(),
        passThroughOnException: vi.fn(),
      } as unknown as ExecutionContext,
    );
  }

  it("forwards the renewed login cookie alongside the new access cookie", async () => {
    const renewedCookie =
      "better-auth.session_token=renewed; Max-Age=604800; Path=/; HttpOnly";
    getSession.mockResolvedValue({
      response: {
        session: { token: "session-1" },
        user: { id: "user-1", email: "user@example.com", name: "User" },
      },
      headers: new Headers({ "Set-Cookie": renewedCookie }),
    });

    const response = await refreshAccessToken();
    expect(response.status).toBe(200);
    const cookies = getSetCookieHeaders(response.headers);
    expect(cookies).toContain(renewedCookie);
    expect(cookies).toContainEqual(
      expect.stringMatching(/^liaoran_access=.+Max-Age=600/),
    );
    expect(getSession).toHaveBeenCalledWith({
      headers: expect.any(Headers),
      returnHeaders: true,
    });
  });

  it("forwards session-cookie removal and clears expired access credentials", async () => {
    const clearCookie =
      "better-auth.session_token=; Max-Age=0; Path=/; HttpOnly";
    getSession.mockResolvedValue({
      response: null,
      headers: new Headers({ "Set-Cookie": clearCookie }),
    });

    const response = await refreshAccessToken();
    expect(response.status).toBe(401);
    const cookies = getSetCookieHeaders(response.headers);
    expect(cookies).toContain(clearCookie);
    expect(cookies).toContainEqual(
      expect.stringMatching(/^liaoran_access=;.*Max-Age=0/),
    );
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});
