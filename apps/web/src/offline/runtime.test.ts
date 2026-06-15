import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const anonymousKey = "liaoran-offline:anonymous:v1";
const anonymousOutboxKey = `${anonymousKey}:outbox`;
const userKey = "liaoran-offline:user-1:v1";
const userOutboxKey = `${userKey}:outbox`;

describe("web offline runtime session scope", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
  });

  it("migrates anonymous outbox writes to the authenticated user scope", async () => {
    vi.stubGlobal("navigator", {
      onLine: true,
      locks: undefined,
    });

    const stored = new Map<string, string>([
      [
        anonymousKey,
        JSON.stringify({
          version: 1,
          persistedAt: 1,
          state: { mutations: [], queries: [] },
        }),
      ],
      [
        anonymousOutboxKey,
        JSON.stringify([
          {
            opId: "op-anonymous",
            entity: "task",
            kind: "update",
            entityId: "t-anonymous",
            payload: { title: "queued before scope bind" },
            enqueuedAt: 1,
            attempts: 0,
          },
        ]),
      ],
    ]);
    const setItem = vi.fn(async (key: string, value: string) => {
      stored.set(key, value);
    });
    const removeItem = vi.fn(async (key: string) => {
      stored.delete(key);
    });

    vi.doMock("@/api/client", () => ({
      api: {
        get: vi.fn(),
        post: vi.fn(),
        patch: vi.fn(async () => {
          throw new TypeError("offline");
        }),
        put: vi.fn(),
        delete: vi.fn(),
      },
    }));
    vi.doMock("@/lib/offline-storage", () => ({
      offlineStorage: {
        getItem: vi.fn(async (key: string) => stored.get(key) ?? null),
        setItem,
        removeItem,
      },
    }));
    vi.doMock("@/lib/session-cache", () => ({
      readCachedSession: vi.fn(() => null),
      clearCachedSession: vi.fn(),
    }));
    vi.doMock("@/query-client", () => ({
      queryClient: new QueryClient(),
    }));

    const { bindOfflineSession, offlineRuntime } = await import("./runtime");

    await bindOfflineSession("user-1");

    expect(stored.has(anonymousOutboxKey)).toBe(false);
    expect(stored.has(anonymousKey)).toBe(false);
    expect(removeItem).toHaveBeenCalledWith(anonymousOutboxKey);
    expect(removeItem).toHaveBeenCalledWith(anonymousKey);
    expect(JSON.parse(stored.get(userKey) ?? "{}")).toEqual(
      expect.objectContaining({ version: 1 }),
    );
    expect(JSON.parse(stored.get(userOutboxKey) ?? "[]")).toEqual([
      expect.objectContaining({
        opId: "op-anonymous",
        entityId: "t-anonymous",
      }),
    ]);

    await offlineRuntime.enqueue({
      entity: "task",
      kind: "update",
      entityId: "t-after-bind",
      payload: { title: "stored under user scope" },
    });

    const userOps = JSON.parse(stored.get(userOutboxKey) ?? "[]") as Array<{
      entityId: string;
    }>;
    expect(userOps.map((op) => op.entityId)).toContain("t-after-bind");
    expect(setItem).toHaveBeenLastCalledWith(userOutboxKey, expect.any(String));
  });
});
