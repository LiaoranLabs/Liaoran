import { afterEach, describe, expect, it, vi } from "vitest";

import { useUiStore } from "@/stores/ui";
import { requestAccessToken } from "./access-token-request";

describe("requestAccessToken", () => {
  afterEach(() => {
    useUiStore.getState().setLocale("en");
    vi.unstubAllGlobals();
  });

  it("sends the selected app locale", async () => {
    useUiStore.getState().setLocale("zh-CN");
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await requestAccessToken();

    expect(fetchMock).toHaveBeenCalledWith("/api/auth/access-token", {
      method: "POST",
      credentials: "include",
      headers: { "x-liaoran-locale": "zh-CN" },
    });
  });

  it("forwards the sync request's cancellation signal to token refresh", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await requestAccessToken(controller.signal);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/access-token",
      expect.objectContaining({
        signal: controller.signal,
        credentials: "include",
      }),
    );
  });
});
