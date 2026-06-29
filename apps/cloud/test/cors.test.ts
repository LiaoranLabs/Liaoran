import { describe, expect, it } from "vitest";
import { getAllowedCorsOrigin } from "../src/lib/cors";

describe("getAllowedCorsOrigin", () => {
  it("allows any browser origin in dev", () => {
    expect(
      getAllowedCorsOrigin(
        "http://host.docker.internal:8081",
        "http://192.168.1.100:8787/api/auth-modes",
        { IS_DEV: "1" },
      ),
    ).toBe("http://host.docker.internal:8081");
    expect(
      getAllowedCorsOrigin(
        "https://random-preview.example",
        "http://192.168.1.100:8787/api/auth-modes",
        { IS_DEV: "1" },
      ),
    ).toBe("https://random-preview.example");
    expect(
      getAllowedCorsOrigin(
        "http://host.docker.internal:8081",
        "https://liaoran.com/api/auth-modes",
        {},
      ),
    ).toBeUndefined();
  });

  it("allows same-origin, configured auth origin, and native deep-link origin", () => {
    expect(
      getAllowedCorsOrigin(
        "https://liaoran.com",
        "https://liaoran.com/api/auth-modes",
        {},
      ),
    ).toBe("https://liaoran.com");
    expect(
      getAllowedCorsOrigin(
        "https://app.liaoran.com",
        "https://api.liaoran.com/api/auth-modes",
        { BETTER_AUTH_URL: "https://app.liaoran.com" },
      ),
    ).toBe("https://app.liaoran.com");
    expect(
      getAllowedCorsOrigin(
        "liaoran://",
        "https://liaoran.com/api/auth-modes",
        {},
      ),
    ).toBe("liaoran://");
  });

  it("allows explicitly trusted deployed frontend origins", () => {
    expect(
      getAllowedCorsOrigin(
        "https://liaoran-mobile.pages.dev",
        "https://api.liaoran.com/api/auth/access-token",
        {
          BETTER_AUTH_TRUSTED_ORIGINS:
            "https://liaoran-mobile.pages.dev, https://preview.liaoran.pages.dev/app",
        },
      ),
    ).toBe("https://liaoran-mobile.pages.dev");
    expect(
      getAllowedCorsOrigin(
        "https://preview.liaoran.pages.dev",
        "https://api.liaoran.com/api/auth/access-token",
        {
          BETTER_AUTH_TRUSTED_ORIGINS:
            "https://liaoran-mobile.pages.dev, https://preview.liaoran.pages.dev/app",
        },
      ),
    ).toBe("https://preview.liaoran.pages.dev");
  });

  it("allows the production mobile web origin to call the apex API", () => {
    expect(
      getAllowedCorsOrigin(
        "https://m.liaoran.com",
        "https://liaoran.com/api/auth/access-token",
        {},
      ),
    ).toBe("https://m.liaoran.com");
  });
});
