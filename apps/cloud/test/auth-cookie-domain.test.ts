import { describe, expect, it } from "vitest";
import { getCrossSubDomainCookieConfig } from "../src/lib/auth-server";

describe("getCrossSubDomainCookieConfig", () => {
  it("shares Better Auth cookies across liaoran.com and subdomains in production", () => {
    expect(
      getCrossSubDomainCookieConfig({
        BETTER_AUTH_URL: "https://liaoran.com",
      }),
    ).toEqual({ enabled: true, domain: "liaoran.com" });

    expect(
      getCrossSubDomainCookieConfig({
        BETTER_AUTH_URL: "https://api.liaoran.com",
      }),
    ).toEqual({ enabled: true, domain: "liaoran.com" });
  });

  it("allows an explicit root cookie domain override", () => {
    expect(
      getCrossSubDomainCookieConfig({
        BETTER_AUTH_COOKIE_DOMAIN: ".example.com",
      }),
    ).toEqual({ enabled: true, domain: "example.com" });
  });

  it("does not enable cross-subdomain cookies for localhost development", () => {
    expect(
      getCrossSubDomainCookieConfig({
        BETTER_AUTH_URL: "http://localhost:8787",
      }),
    ).toBeUndefined();
  });
});
