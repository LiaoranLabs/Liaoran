import { describe, expect, it } from "vitest";
import { getConfiguredSocialProviders } from "../src/routes/auth";

describe("getConfiguredSocialProviders", () => {
  it("exposes Apple when the Apple OAuth credentials are configured", () => {
    expect(
      getConfiguredSocialProviders({
        GITHUB_CLIENT_ID: "github-client",
        GITHUB_CLIENT_SECRET: "github-secret",
        GOOGLE_CLIENT_ID: "google-client",
        GOOGLE_CLIENT_SECRET: "google-secret",
        APPLE_CLIENT_ID: "com.liaoran.web",
        APPLE_CLIENT_SECRET: "apple-client-secret-jwt",
      }),
    ).toEqual(["github", "google", "apple"]);
  });

  it("exposes Apple when the Apple OAuth signing key is configured", () => {
    expect(
      getConfiguredSocialProviders({
        APPLE_CLIENT_ID: "com.liaoran.web",
        APPLE_TEAM_ID: "TEAM123456",
        APPLE_KEY_ID: "KEY1234567",
        APPLE_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\nkey\n-----END PRIVATE KEY-----",
      }),
    ).toEqual(["apple"]);
  });

  it("does not expose Apple from a partial Apple OAuth configuration", () => {
    expect(
      getConfiguredSocialProviders({
        APPLE_CLIENT_ID: "com.liaoran.web",
      }),
    ).not.toContain("apple");
  });
});
