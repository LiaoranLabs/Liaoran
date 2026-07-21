import { describe, expect, it } from "vitest";

import { getSocialAuthCallbackURL } from "./auth-redirect";
import {
  getSocialAuthErrorCallbackURL,
  parseSocialAuthFailure,
  removeSocialAuthFailureParams,
  restoreSocialAuthRedirectState,
} from "./auth-failure";

describe("social auth failure helpers", () => {
  it("maps the Apple missing-email callback to the dedicated failure", () => {
    expect(
      parseSocialAuthFailure("?error=email_not_found&provider=apple"),
    ).toEqual({
      provider: "apple",
      reason: "apple_email_unavailable",
      redirectTo: "/inbox",
    });
    expect(
      parseSocialAuthFailure("?error=user_email_not_found&provider=apple"),
    ).toEqual({
      provider: "apple",
      reason: "apple_email_unavailable",
      redirectTo: "/inbox",
    });
  });

  it("maps unknown failures to the generic state without reading descriptions", () => {
    expect(
      parseSocialAuthFailure(
        "?error=unexpected_provider_failure&error_description=Sensitive+details&provider=google",
      ),
    ).toEqual({
      provider: "google",
      reason: "oauth_failed",
      redirectTo: "/inbox",
    });
  });

  it("keeps user cancellation silent and ignores unrecognized providers", () => {
    expect(
      parseSocialAuthFailure("?error=access_denied&provider=apple"),
    ).toEqual({ provider: "apple", reason: null, redirectTo: "/inbox" });
    expect(
      parseSocialAuthFailure("?error=email_not_found&provider=not-real"),
    ).toEqual({
      provider: null,
      reason: "oauth_failed",
      redirectTo: "/inbox",
    });
  });

  it("removes only consumed callback fields", () => {
    expect(
      removeSocialAuthFailureParams(
        "?native=1&error=email_not_found&callbackURL=liaoran%3A%2F%2Fauth%2Fcallback&provider=apple&view=compact&redirectTo=%2Ffilters%3Fview%3Dtoday%23saved&error_description=nope",
      ),
    ).toBe(
      "?native=1&callbackURL=liaoran%3A%2F%2Fauth%2Fcallback&view=compact",
    );
  });

  it("builds an absolute, provider-scoped callback and preserves handoff data", () => {
    expect(
      getSocialAuthErrorCallbackURL(
        "https://liaoran.com",
        "apple",
        { redirectTo: "/filters?view=today#saved" },
        "?native=1&callbackURL=liaoran%3A%2F%2Fauth%2Fcallback&error=stale",
      ),
    ).toBe(
      "https://liaoran.com/login?native=1&callbackURL=liaoran%3A%2F%2Fauth%2Fcallback&provider=apple&redirectTo=%2Ffilters%3Fview%3Dtoday%23saved",
    );
  });

  it("restores the protected destination from an OAuth error callback", () => {
    const failure = parseSocialAuthFailure(
      "?error=server_error&provider=apple&redirectTo=%2Fprojects%2Fp-1%3Fview%3Dboard%23today",
    );

    expect(failure).not.toBeNull();
    expect(
      restoreSocialAuthRedirectState({ source: "protected" }, failure!),
    ).toEqual({
      source: "protected",
      redirectTo: "/projects/p-1?view=board#today",
    });
    expect(
      getSocialAuthCallbackURL(
        restoreSocialAuthRedirectState(undefined, failure!),
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
      ),
    ).toBe("/projects/p-1?view=board#today");
  });

  it("falls back safely when a callback tries to restore an external destination", () => {
    const failure = parseSocialAuthFailure(
      "?error=server_error&provider=apple&redirectTo=https%3A%2F%2Fevil.example",
    );

    expect(failure?.redirectTo).toBe("/inbox");
    expect(
      getSocialAuthErrorCallbackURL(
        "https://liaoran.com",
        "apple",
        { redirectTo: "//evil.example" },
      ),
    ).toBe("https://liaoran.com/login?provider=apple&redirectTo=%2Finbox");
  });
});
