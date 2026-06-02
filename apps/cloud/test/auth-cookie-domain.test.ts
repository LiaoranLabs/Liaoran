import { describe, expect, it } from "vitest";
import {
  getAuthBaseURL,
  getCrossSubDomainCookieConfig,
  getUseSecureCookies,
} from "../src/lib/auth-server";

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

  it("does not enable production cookie domains in local dev", () => {
    expect(
      getCrossSubDomainCookieConfig({
        IS_DEV: "1",
        BETTER_AUTH_URL: "https://liaoran.com",
      }),
    ).toBeUndefined();

    expect(
      getCrossSubDomainCookieConfig({
        IS_DEV: "1",
        BETTER_AUTH_COOKIE_DOMAIN: ".liaoran.com",
      }),
    ).toBeUndefined();
  });

  it("lets Better Auth infer request-local base URL in local dev", () => {
    expect(
      getAuthBaseURL({
        IS_DEV: "1",
        BETTER_AUTH_URL: "https://liaoran.com",
      }),
    ).toBeUndefined();

    expect(
      getAuthBaseURL({
        BETTER_AUTH_URL: "https://liaoran.com",
      }),
    ).toBe("https://liaoran.com");
  });

  it("disables secure cookies in local dev over plain HTTP", () => {
    expect(getUseSecureCookies({ IS_DEV: "1" })).toBe(false);
    expect(getUseSecureCookies({})).toBeUndefined();
  });
});
