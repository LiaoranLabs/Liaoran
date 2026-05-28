import { describe, expect, it } from "vitest";
import { getTrustedAuthOrigins } from "../src/lib/auth-server";

describe("getTrustedAuthOrigins", () => {
  it("allows LAN RNW preview origins only in dev", () => {
    const request = new Request("http://192.168.1.5:8787/api/auth/session", {
      headers: { Origin: "http://192.168.1.5:4174" },
    });

    expect(
      getTrustedAuthOrigins(request, {
        IS_DEV: "1",
        BETTER_AUTH_URL: "http://192.168.1.5:8787",
      }),
    ).toContain("http://192.168.1.5:4174");

    expect(
      getTrustedAuthOrigins(request, {
        BETTER_AUTH_URL: "http://192.168.1.5:8787",
      }),
    ).not.toContain("http://192.168.1.5:4174");
  });
});
