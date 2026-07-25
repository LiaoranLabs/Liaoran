import { describe, expect, it } from "vitest";
import { buildSocialProviders } from "../src/lib/auth-server";
import { getAuthModes, getConfiguredSocialProviders } from "../src/routes/auth";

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

describe("getAuthModes", () => {
  it("exposes the public Google client id without exposing the secret", () => {
    const modes = getAuthModes({
      IS_DEV: "1",
      GOOGLE_CLIENT_ID: " google-client ",
      GOOGLE_CLIENT_SECRET: "google-secret",
    });

    expect(modes).toEqual({
      emailAuth: true,
      socialProviders: ["google"],
      googleClientId: "google-client",
      devVerificationCode: "000000",
    });
    expect(modes).not.toHaveProperty("GOOGLE_CLIENT_SECRET");
    expect(modes).not.toHaveProperty("googleClientSecret");
  });

  it("enables email auth in prod when the mailer is configured (real codes, no dev code)", () => {
    const modes = getAuthModes({ SEND_EMAIL: {}, EMAIL_FROM: "noreply@liaoran.com" });
    expect(modes.emailAuth).toBe(true);
    expect(modes).not.toHaveProperty("devVerificationCode");
  });

  it("keeps email/password off in prod without a mailer", () => {
    const modes = getAuthModes({ GOOGLE_CLIENT_ID: "google-client" });
    expect(modes.emailAuth).toBe(false);
  });

  it("omits the public Google client id when it is blank", () => {
    expect(
      getAuthModes({
        GOOGLE_CLIENT_ID: " ",
        GOOGLE_CLIENT_SECRET: "google-secret",
      }),
    ).not.toHaveProperty("googleClientId");
  });
});

describe("buildSocialProviders", () => {
  it("builds every provider from complete credentials", async () => {
    const env = {
      GITHUB_CLIENT_ID: "github-client",
      GITHUB_CLIENT_SECRET: "github-secret",
      GOOGLE_CLIENT_ID: "google-client",
      GOOGLE_CLIENT_SECRET: "google-secret",
      APPLE_CLIENT_ID: "com.liaoran.web",
      APPLE_CLIENT_SECRET: "apple-client-secret-jwt",
      APPLE_APP_BUNDLE_IDENTIFIER: "com.liaoran.app",
    };

    await expect(buildSocialProviders(env)).resolves.toEqual({
      github: {
        clientId: "github-client",
        clientSecret: "github-secret",
      },
      google: {
        clientId: "google-client",
        clientSecret: "google-secret",
      },
      apple: {
        clientId: "com.liaoran.web",
        clientSecret: "apple-client-secret-jwt",
        appBundleIdentifier: "com.liaoran.app",
        audience: ["com.liaoran.web", "com.liaoran.app"],
        mapProfileToUser: expect.any(Function),
      },
    });
  });

  it("omits providers whose credentials are incomplete", async () => {
    const env = {
      GITHUB_CLIENT_ID: "github-client",
      GOOGLE_CLIENT_SECRET: "google-secret",
      APPLE_CLIENT_ID: "com.liaoran.web",
    };

    // Apple is configured but its client secret hasn't resolved.
    await expect(buildSocialProviders(env)).resolves.toEqual({});
  });

  it("builds Apple without the optional app bundle identifier", async () => {
    await expect(
      buildSocialProviders({
        APPLE_CLIENT_ID: "com.liaoran.web",
        APPLE_CLIENT_SECRET: "apple-client-secret-jwt",
      }),
    ).resolves.toEqual({
      apple: {
        clientId: "com.liaoran.web",
        clientSecret: "apple-client-secret-jwt",
        mapProfileToUser: expect.any(Function),
      },
    });
  });
});
