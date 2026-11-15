import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  vi.stubGlobal("window", new EventTarget());
});

vi.mock("./access-token-request", () => ({ requestAccessToken: vi.fn() }));

import {
  focusManager,
  onlineManager,
  QueryObserver,
} from "@tanstack/react-query";
import { queryClient } from "@/query-client";
import { requestAccessToken } from "./access-token-request";
import {
  accessSessionQuery,
  clearAccessSession,
  getAccessSession,
  invalidateAccessSession,
} from "./access-session";

const request = vi.mocked(requestAccessToken);
const subscriptions: (() => void)[] = [];

function tokenResponse(userId = "user-1") {
  const expiresAt = Math.floor(Date.now() / 1000) + 600;
  const claims = btoa(JSON.stringify({ sub: userId, exp: expiresAt }));
  return Response.json({ token: `header.${claims}.signature`, expiresAt });
}

function observeSession() {
  const observer = new QueryObserver(queryClient, accessSessionQuery);
  subscriptions.push(observer.subscribe(() => undefined));
  return observer;
}

describe("access session lifecycle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-22T10:00:00Z"));
    request.mockReset();
    request.mockImplementation(async () => tokenResponse());
    focusManager.setFocused(true);
    onlineManager.setOnline(true);
    queryClient.mount();
  });

  afterEach(() => {
    subscriptions.splice(0).forEach((unsubscribe) => unsubscribe());
    queryClient.clear();
    queryClient.unmount();
    vi.useRealTimers();
  });

  it("reuses a fresh token and shares concurrent refreshes", async () => {
    const [first, second] = await Promise.all([
      getAccessSession(),
      getAccessSession(),
    ]);
    expect(first).toEqual(second);
    await getAccessSession();
    expect(request).toHaveBeenCalledTimes(1);

    await Promise.all([getAccessSession(true), getAccessSession(true)]);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("preserves Unicode display names when refreshing the access session", async () => {
    const expiresAt = Math.floor(Date.now() / 1000) + 600;
    const bytes = new TextEncoder().encode(
      JSON.stringify({ sub: "user-1", name: "林晓 🌱", exp: expiresAt }),
    );
    const payload = btoa(String.fromCharCode(...bytes));
    request.mockResolvedValueOnce(
      Response.json({ token: `header.${payload}.signature`, expiresAt }),
    );
    expect((await getAccessSession(true)).session?.user.name).toBe("林晓 🌱");
  });

  it("renews thirty seconds before expiry while the app is open", async () => {
    const first = await getAccessSession();
    const observer = observeSession();

    await vi.advanceTimersByTimeAsync(569_999);
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);

    expect(request).toHaveBeenCalledTimes(2);
    expect(observer.getCurrentResult().data?.expiresAt).toBe(
      first.expiresAt! + 570,
    );
  });

  it("revalidates an expired token when a background tab becomes active", async () => {
    await getAccessSession();
    observeSession();
    focusManager.setFocused(false);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(request).toHaveBeenCalledTimes(1);

    focusManager.setFocused(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("publishes a rejected refresh to every session observer and stops renewal", async () => {
    await getAccessSession();
    const observer = observeSession();
    request.mockResolvedValueOnce(new Response(null, { status: 401 }));

    await getAccessSession(true);
    expect(observer.getCurrentResult().data?.session).toBeNull();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("keeps the session during network failures and retries renewal", async () => {
    await getAccessSession();
    const observer = observeSession();
    request.mockRejectedValueOnce(new TypeError("network down"));

    await expect(getAccessSession(true)).rejects.toThrow("network down");
    expect(observer.getCurrentResult().data?.session?.user.id).toBe("user-1");

    await vi.advanceTimersByTimeAsync(30_000);
    expect(request).toHaveBeenCalledTimes(3);
    expect(observer.getCurrentResult().error).toBeNull();
  });

  it("attempts validation offline so cached-session fallback can handle the failure", async () => {
    onlineManager.setOnline(false);
    request.mockRejectedValueOnce(new TypeError("offline"));

    await expect(getAccessSession()).rejects.toThrow("offline");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("invalidates websocket credentials without removing the current session", async () => {
    await getAccessSession();
    const observer = observeSession();
    invalidateAccessSession();

    expect(observer.getCurrentResult().data?.session?.user.id).toBe("user-1");
    expect(request).toHaveBeenCalledTimes(1);
    await getAccessSession();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("cancels an old refresh when signing out so it cannot restore the session", async () => {
    let finish!: (response: Response) => void;
    request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = getAccessSession();
    const cancelled = expect(pending).rejects.toBeDefined();
    const signal = request.mock.calls[0][0]!;

    clearAccessSession();
    expect(signal.aborted).toBe(true);
    finish(tokenResponse());
    await cancelled;
    expect(
      queryClient.getQueryData(accessSessionQuery.queryKey),
    ).toBeUndefined();

    request.mockResolvedValueOnce(tokenResponse("user-2"));
    expect((await getAccessSession()).session?.user.id).toBe("user-2");
  });
});
