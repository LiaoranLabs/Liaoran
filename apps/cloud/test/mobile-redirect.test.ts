import { describe, expect, it } from "vitest";
import { getMobileWebRedirectUrl } from "../src/lib/mobile-redirect";

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const DESKTOP_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

function documentRequest(url: string, userAgent = IPHONE_UA): Request {
  return new Request(url, {
    headers: {
      accept: "text/html,application/xhtml+xml",
      "sec-fetch-dest": "document",
      "user-agent": userAgent,
    },
  });
}

describe("getMobileWebRedirectUrl", () => {
  it("does not redirect mobile document navigations to normal web routes", () => {
    expect(
      getMobileWebRedirectUrl(
        documentRequest("https://liaoran.com/today?view=inbox"),
      ),
    ).toBeUndefined();
    expect(
      getMobileWebRedirectUrl(documentRequest("https://liaoran.com/")),
    ).toBeUndefined();
  });

  it("redirects mobile document navigations to the web login route", () => {
    expect(
      getMobileWebRedirectUrl(
        documentRequest("https://liaoran.com/login?redirectTo=%2Ftoday"),
      ),
    ).toBe("https://m.liaoran.com/");
  });

  it("does not redirect desktop browsers or already-mobile hosts", () => {
    expect(
      getMobileWebRedirectUrl(
        documentRequest("https://liaoran.com/today", DESKTOP_UA),
      ),
    ).toBeUndefined();
    expect(
      getMobileWebRedirectUrl(documentRequest("https://m.liaoran.com/today")),
    ).toBeUndefined();
  });

  it("does not redirect APIs, OAuth launchers, agent sockets, artifacts, or assets", () => {
    for (const path of [
      "/api/tasks",
      "/api/auth/access-token",
      "/oauth/start/google",
      "/signin/google",
      "/agents/liaoran-task-agent/task-1",
      "/artifacts/task-1/file.txt",
      "/health",
      "/assets/index.js",
    ]) {
      expect(
        getMobileWebRedirectUrl(documentRequest(`https://liaoran.com${path}`)),
        path,
      ).toBeUndefined();
    }
  });

  it("only redirects safe HTML document requests", () => {
    expect(
      getMobileWebRedirectUrl(
        new Request("https://liaoran.com/today", {
          method: "POST",
          headers: { accept: "text/html", "user-agent": IPHONE_UA },
        }),
      ),
    ).toBeUndefined();
    expect(
      getMobileWebRedirectUrl(
        new Request("https://liaoran.com/api/tasks", {
          headers: { accept: "application/json", "user-agent": IPHONE_UA },
        }),
      ),
    ).toBeUndefined();
  });
});
