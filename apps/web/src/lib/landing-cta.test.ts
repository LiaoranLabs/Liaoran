import { describe, expect, it } from "vitest";

import { getLandingCtaHref } from "./landing-cta";

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const DESKTOP_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

describe("getLandingCtaHref", () => {
  it("sends signed-in mobile apex visitors to mobile web", () => {
    expect(
      getLandingCtaHref({
        isSignedIn: true,
        hostname: "liaoran.com",
        userAgent: IPHONE_UA,
      }),
    ).toBe("https://m.liaoran.com/");
  });

  it("keeps signed-in desktop visitors on the web app", () => {
    expect(
      getLandingCtaHref({
        isSignedIn: true,
        hostname: "liaoran.com",
        userAgent: DESKTOP_UA,
      }),
    ).toBe("/today");
  });

  it("keeps signed-out visitors on the web login entry", () => {
    expect(
      getLandingCtaHref({
        isSignedIn: false,
        hostname: "liaoran.com",
        userAgent: IPHONE_UA,
      }),
    ).toBe("/login");
  });
});
