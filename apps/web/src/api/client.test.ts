import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => {
  const mock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", mock);
  return mock;
});

vi.mock("@/stores/ui", () => ({
  useUiStore: { getState: () => ({ locale: "en" }) },
}));

import { queryClient } from "@/query-client";
import { accessSessionQuery, getAccessSession } from "@/lib/access-session";
import { pinSpaceActor } from "@/lib/space-session";
import { api, personalApi } from "./client";

pinSpaceActor("user-1");

function tokenResponse(userId = "user-1") {
  const expiresAt = Math.floor(Date.now() / 1000) + 600;
  const claims = btoa(JSON.stringify({ sub: userId, exp: expiresAt }));
  return Response.json({ token: `header.${claims}.signature`, expiresAt });
}

describe("web API authentication recovery", () => {
  beforeEach(() => {
    fetchMock.mockReset();
  });

  afterEach(() => {
    queryClient.clear();
    vi.useRealTimers();
  });

  it("renews an expired session once before sending requests after a background pause", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValueOnce(tokenResponse());
    await getAccessSession();
    vi.setSystemTime(Date.now() + 601_000);
    fetchMock
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(Response.json({ ok: true }));

    const results = await Promise.all([
      personalApi.get("/spaces"),
      api.get("/tasks"),
    ]);
    expect(results).toEqual([{ ok: true }, { ok: true }]);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/auth/access-token",
      "/api/auth/access-token",
      "/api/spaces",
      "/api/tasks",
    ]);
  });

  it("does not send a write when an in-flight refresh switches accounts", async () => {
    fetchMock.mockResolvedValueOnce(tokenResponse());
    await getAccessSession();
    fetchMock.mockResolvedValueOnce(tokenResponse("user-2"));
    const refresh = getAccessSession(true);
    const write = api.post("/sync/mutate", { id: "task-1" });
    await expect(write).rejects.toMatchObject({ status: 401 });
    await refresh;
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("recovers after a failed renewal without sending a request with expired credentials", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValueOnce(tokenResponse());
    await getAccessSession();
    vi.setSystemTime(Date.now() + 601_000);
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(personalApi.get("/spaces")).rejects.toThrow("Failed to fetch");
    expect(
      queryClient.getQueryData(accessSessionQuery.queryKey)?.session?.user.id,
    ).toBe("user-1");
    fetchMock
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(Response.json({ ok: true }));
    await expect(personalApi.get("/spaces")).resolves.toEqual({ ok: true });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/auth/access-token",
      "/api/auth/access-token",
      "/api/auth/access-token",
      "/api/spaces",
    ]);
  });

  it("stops pending requests when renewal confirms the login expired", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValueOnce(tokenResponse());
    await getAccessSession();
    vi.setSystemTime(Date.now() + 601_000);
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(api.post("/sync/mutate", {})).rejects.toMatchObject({ status: 401 });
    await expect(personalApi.get("/spaces")).rejects.toMatchObject({ status: 401 });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/auth/access-token",
      "/api/auth/access-token",
    ]);
  });

  it("refreshes and retries an expired access token through the shared session", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(Response.json({ ok: true }));

    await expect(api.get("/tasks")).resolves.toEqual({ ok: true });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/tasks",
      "/api/auth/access-token",
      "/api/tasks",
    ]);
    expect(
      queryClient.getQueryData(accessSessionQuery.queryKey)?.session?.user.id,
    ).toBe("user-1");
  });

  it("clears the shared session when the login session has expired", async () => {
    fetchMock.mockResolvedValueOnce(tokenResponse());
    await getAccessSession();
    fetchMock
      .mockResolvedValueOnce(Response.json({ error: "expired" }, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));

    await expect(api.get("/tasks")).rejects.toMatchObject({ status: 401 });
    expect(
      queryClient.getQueryData(accessSessionQuery.queryKey)?.session,
    ).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("does not replay a cancelled mutation after a shared refresh completes", async () => {
    let finish!: (response: Response) => void;
    let started!: () => void;
    const refreshing = new Promise<void>((resolve) => {
      started = resolve;
    });
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockImplementationOnce(
        () => new Promise((resolve) => {
          finish = resolve;
          started();
        }),
      );
    const controller = new AbortController();
    const pending = api.post("/sync/mutate", { id: "task-1" }, controller.signal);
    await refreshing;
    controller.abort(new Error("sync stopped"));
    finish(tokenResponse());

    await expect(pending).rejects.toThrow("sync stopped");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
