import { describe, expect, it } from "vitest";
import { appendSessionToOAuthRedirect } from "../src/lib/auth-server";
import {
  buildOAuthFinishCallbackURL,
  getSetCookieHeaders,
  normalizeAuthHandlerRequest,
  resolveOAuthErrorCallbackURL,
  resolveOAuthSignOutCallbackURL,
} from "../src/routes/auth";

describe("buildOAuthFinishCallbackURL", () => {
  it("keeps Better Auth's callback on the auth origin before returning to RNW", () => {
    expect(
      buildOAuthFinishCallbackURL(
        "https://liaoran.com/oauth/start/google?callbackURL=https%3A%2F%2Fm.liaoran.com%2Fauth%2Fcallback",
        "https://m.liaoran.com/auth/callback",
      ),
    ).toBe(
      "https://liaoran.com/oauth/finish?callbackURL=https%3A%2F%2Fm.liaoran.com%2Fauth%2Fcallback",
    );
  });
});

describe("resolveOAuthSignOutCallbackURL", () => {
  it("allows only app and mobile-web auth callbacks", () => {
    expect(resolveOAuthSignOutCallbackURL("liaoran://auth/callback")).toBe(
      "liaoran://auth/callback",
    );
    expect(
      resolveOAuthSignOutCallbackURL("https://m.liaoran.com/auth/callback"),
    ).toBe("https://m.liaoran.com/auth/callback");
    expect(
      resolveOAuthSignOutCallbackURL("https://evil.example/auth/callback"),
    ).toBeUndefined();
    expect(resolveOAuthSignOutCallbackURL("liaoran://settings")).toBeUndefined();
  });
});

describe("resolveOAuthErrorCallbackURL", () => {
  it("builds provider-aware native and mobile-web error callbacks", () => {
    expect(
      resolveOAuthErrorCallbackURL(
        "liaoran://auth/callback",
        "apple",
      ),
    ).toBe("liaoran://auth/callback?provider=apple");
    expect(
      resolveOAuthErrorCallbackURL(
        "https://m.liaoran.com/auth/callback",
        "google",
      ),
    ).toBe("https://m.liaoran.com/auth/callback?provider=google");
  });

  it("accepts only the callback derived from the trusted success target", () => {
    expect(
      resolveOAuthErrorCallbackURL(
        "liaoran://auth/callback",
        "apple",
        "liaoran://auth/callback?provider=apple",
      ),
    ).toBe("liaoran://auth/callback?provider=apple");
    expect(
      resolveOAuthErrorCallbackURL(
        "liaoran://auth/callback",
        "apple",
        "https://evil.example/auth/callback?provider=apple",
      ),
    ).toBeUndefined();
    expect(
      resolveOAuthErrorCallbackURL(
        "https://evil.example/auth/callback",
        "apple",
      ),
    ).toBeUndefined();
  });
});

describe("getSetCookieHeaders", () => {
  it("preserves multiple Better Auth cookie clear headers", () => {
    const headers = new Headers();
    headers.append(
      "Set-Cookie",
      "better-auth.session_token=; Max-Age=0; Path=/; HttpOnly",
    );
    headers.append(
      "Set-Cookie",
      "better-auth.session_data=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/",
    );

    expect(getSetCookieHeaders(headers)).toEqual([
      "better-auth.session_token=; Max-Age=0; Path=/; HttpOnly",
      "better-auth.session_data=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/",
    ]);
  });
});

describe("normalizeAuthHandlerRequest", () => {
  it("accepts empty sign-out posts from older clients without content-type", async () => {
    const request = normalizeAuthHandlerRequest(
      new Request("https://liaoran.com/api/auth/sign-out", {
        method: "POST",
        headers: {
          Cookie: "better-auth.session_token=session-1",
          Origin: "https://m.liaoran.com",
        },
      }),
    );

    expect(request.headers.get("Content-Type")).toBe("application/json");
    expect(request.headers.get("Cookie")).toBe(
      "better-auth.session_token=session-1",
    );
    expect(await request.text()).toBe("{}");
  });

  it("leaves JSON sign-out posts unchanged", async () => {
    const request = normalizeAuthHandlerRequest(
      new Request("https://liaoran.com/api/auth/sign-out", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{\"keep\":true}",
      }),
    );

    expect(request.headers.get("Content-Type")).toBe("application/json");
    expect(await request.text()).toBe("{\"keep\":true}");
  });
});

describe("appendSessionToOAuthRedirect", () => {
  it("adds bearer payloads to native OAuth callbacks", () => {
    expect(
      appendSessionToOAuthRedirect(
        "liaoran://auth/callback",
        {},
        { token: "native-token", userId: "user-1" },
      ),
    ).toBe("liaoran://auth/callback?token=native-token&userId=user-1");
  });

  it("adds bearer payloads to trusted RNW OAuth callbacks", () => {
    expect(
      appendSessionToOAuthRedirect(
        "https://m.liaoran.com/auth/callback",
        {},
        { token: "web-token", userId: "user-2" },
      ),
    ).toBe("https://m.liaoran.com/auth/callback?token=web-token&userId=user-2");
  });

  it("keeps apex web OAuth callbacks on the auth host", () => {
    expect(
      appendSessionToOAuthRedirect(
        "https://liaoran.com/auth/callback",
        {},
        { token: "web-token", userId: "user-2" },
      ),
    ).toBe("https://liaoran.com/auth/callback?token=web-token&userId=user-2");
  });

  it("does not add bearer payloads to arbitrary web redirects", () => {
    expect(
      appendSessionToOAuthRedirect(
        "https://m.liaoran.com/",
        {},
        { token: "web-token", userId: "user-2" },
      ),
    ).toBeUndefined();
    expect(
      appendSessionToOAuthRedirect(
        "https://evil.example/auth/callback",
        {},
        { token: "web-token", userId: "user-2" },
      ),
    ).toBeUndefined();
  });
});
