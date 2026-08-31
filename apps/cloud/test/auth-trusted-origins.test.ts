import { describe, expect, it } from "vitest";
import { getTrustedAuthOrigins } from "../src/lib/auth-server";

describe("getTrustedAuthOrigins", () => {
  it("allows arbitrary RNW preview origins only in dev", () => {
    const request = new Request(
      "http://192.168.1.100:8787/api/auth/access-token",
      {
        headers: { Origin: "http://host.docker.internal:8081" },
      },
    );

    expect(
      getTrustedAuthOrigins(request, {
        IS_DEV: "1",
        BETTER_AUTH_URL: "http://192.168.1.100:8787",
      }),
    ).toContain("http://host.docker.internal:8081");

    expect(
      getTrustedAuthOrigins(request, {
        BETTER_AUTH_URL: "http://192.168.1.100:8787",
      }),
    ).not.toContain("http://host.docker.internal:8081");
  });

  it("includes explicitly trusted deployed frontend origins", () => {
    const request = new Request(
      "https://api.liaoran.com/api/auth/access-token",
      {
        headers: { Origin: "https://liaoran-mobile.pages.dev" },
      },
    );
    const origins = getTrustedAuthOrigins(request, {
      BETTER_AUTH_URL: "https://api.liaoran.com",
      BETTER_AUTH_TRUSTED_ORIGINS:
        "https://liaoran-mobile.pages.dev, invalid, https://preview.liaoran.pages.dev/app",
    });

    expect(origins).toContain("https://liaoran-mobile.pages.dev");
    expect(origins).toContain("https://preview.liaoran.pages.dev");
    expect(origins).not.toContain("invalid");
  });

  it("trusts the production mobile web origin for the apex API", () => {
    const request = new Request("https://liaoran.com/api/auth/access-token", {
      headers: { Origin: "https://m.liaoran.com" },
    });

    expect(getTrustedAuthOrigins(request, {})).toContain(
      "https://m.liaoran.com",
    );
  });

  it("trusts Apple's authorization origin when Apple sign-in is configured", () => {
    expect(
      getTrustedAuthOrigins(undefined, {
        APPLE_CLIENT_ID: "com.liaoran.web",
        APPLE_CLIENT_SECRET: "apple-client-secret-jwt",
      }),
    ).toContain("https://appleid.apple.com");
  });

  it("trusts Apple's authorization origin when Apple dynamic signing is configured", () => {
    expect(
      getTrustedAuthOrigins(undefined, {
        APPLE_CLIENT_ID: "com.liaoran.web",
        APPLE_TEAM_ID: "TEAM123456",
        APPLE_KEY_ID: "KEY1234567",
        APPLE_PRIVATE_KEY:
          "-----BEGIN PRIVATE KEY-----\nkey\n-----END PRIVATE KEY-----",
      }),
    ).toContain("https://appleid.apple.com");
  });
});
