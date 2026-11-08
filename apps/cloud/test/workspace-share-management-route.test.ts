import { getAgentByName } from "agents";
import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { broadcastToUser } from "../src/lib/broadcast";
import { workspaceRouter } from "../src/routes/workspace";

vi.mock("agents", () => ({ getAgentByName: vi.fn() }));
vi.mock("../src/lib/broadcast", () => ({
  broadcastToUser: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../src/lib/auth", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/lib/auth")>();
  return {
    ...original,
    resolveAuth: vi.fn(async () => ({
      user: {
        id: "share-route-user",
        email: "share-route@example.com",
        name: "Share Route",
      },
      sessionId: "share-route-session",
      accessTokenClaims: {},
    })),
  };
});

const LOCATOR = "b".repeat(64);
const SHARE = {
  id: "12345678-1234-4123-8123-123456789abc",
  secret: "C".repeat(43),
  createdAt: "2026-08-30T12:00:00.000Z",
};
const LISTED_SHARE = {
  id: SHARE.id,
  path: "/workspace/report.txt",
  createdAt: SHARE.createdAt,
};
const NEXT_CURSOR = {
  createdAt: "2026-08-29T12:00:00.000Z",
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};
const HANDLE = {
  type: "file" as const,
  size: 42,
  updatedAt: 123,
  mimeType: "text/plain",
};

function createApp(): Hono<{ Bindings: Env }> {
  const app = new Hono<{ Bindings: Env }>();
  app.route("/api/workspace", workspaceRouter);
  return app;
}

function createExecutionCtx() {
  return { waitUntil: vi.fn() };
}

function createRouteEnv() {
  const userData = {
    createWorkspaceFileShare: vi.fn(async () => SHARE),
    getWorkspaceFileShare: vi.fn(async () => SHARE),
    listWorkspaceFileShares: vi.fn(async () => ({
      shares: [LISTED_SHARE],
      nextCursor: null,
    })),
    revokeWorkspaceFileShare: vi.fn(async () => undefined),
    revokeWorkspaceFileShares: vi.fn(async () => undefined),
    revokeWorkspaceFileSharesById: vi.fn(async () => ({ revokedIds: [] })),
  };
  const userDataId = { toString: () => LOCATOR } as DurableObjectId;
  const namespace = {
    idFromName: vi.fn(() => userDataId),
    get: vi.fn(() => userData),
  };
  return {
    env: {
      UserData: namespace,
      UserWorkspace: {},
    } as unknown as Env,
    userData,
  };
}

describe("workspace share management route", () => {
  beforeEach(() => {
    vi.mocked(getAgentByName).mockReset();
    vi.mocked(broadcastToUser).mockClear();
    vi.mocked(getAgentByName).mockResolvedValue({
      lstat: vi.fn(async () => HANDLE),
    } as never);
  });

  it("returns the stable existing URL from GET", async () => {
    const app = createApp();
    const { env, userData } = createRouteEnv();
    const response = await app.request(
      "https://api.example.com/api/workspace/file/share?path=%2Fworkspace%2Freport.txt",
      {},
      env,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      path: "/workspace/report.txt",
      share: {
        id: SHARE.id,
        url: `https://api.example.com/s/${LOCATOR}/${SHARE.id}/${SHARE.secret}`,
        createdAt: SHARE.createdAt,
      },
    });
    expect(userData.getWorkspaceFileShare).toHaveBeenCalledWith({
      ownerUserId: "share-route-user",
      path: "/workspace/report.txt",
    });
    expect(userData.getWorkspaceFileShare).toHaveBeenCalledTimes(2);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("lists active share metadata with an opaque keyset cursor", async () => {
    const app = createApp();
    const { env, userData } = createRouteEnv();
    userData.listWorkspaceFileShares.mockImplementation(async (input) =>
      input.cursor
        ? { shares: [], nextCursor: null }
        : { shares: [LISTED_SHARE], nextCursor: NEXT_CURSOR },
    );
    const response = await app.request(
      "https://api.example.com/api/workspace/file/shares?limit=1",
      {},
      env,
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      shares: Array<{
        id: string;
        path: string;
        fileSize: number;
        createdAt: string;
      }>;
      nextCursor: string | null;
    };
    expect(body).toEqual({
      shares: [
        {
          id: SHARE.id,
          path: LISTED_SHARE.path,
          fileSize: HANDLE.size,
          createdAt: SHARE.createdAt,
        },
      ],
      nextCursor: expect.stringMatching(/^[A-Za-z0-9_-]+$/),
    });
    expect(JSON.stringify(body)).not.toContain(SHARE.secret);
    expect(body.shares[0]).not.toHaveProperty("url");
    expect(userData.listWorkspaceFileShares).toHaveBeenNthCalledWith(1, {
      ownerUserId: "share-route-user",
      limit: 1,
    });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("cloudflare-cdn-cache-control")).toBe(
      "no-store",
    );

    const nextResponse = await app.request(
      `https://api.example.com/api/workspace/file/shares?limit=1&cursor=${body.nextCursor}`,
      {},
      env,
    );
    expect(nextResponse.status).toBe(200);
    expect(userData.listWorkspaceFileShares).toHaveBeenNthCalledWith(2, {
      ownerUserId: "share-route-user",
      limit: 1,
      cursor: NEXT_CURSOR,
    });
  });

  it("filters missing and symlink entries, then revokes their exact ids", async () => {
    const app = createApp();
    const { env, userData } = createRouteEnv();
    const missing = {
      id: "22222222-2222-4222-8222-222222222222",
      path: "/missing.txt",
      createdAt: "2026-08-30T11:00:00.000Z",
    };
    const symlink = {
      id: "33333333-3333-4333-8333-333333333333",
      path: "/shortcut.txt",
      createdAt: "2026-08-30T10:00:00.000Z",
    };
    userData.listWorkspaceFileShares.mockResolvedValue({
      shares: [missing, symlink, LISTED_SHARE],
      nextCursor: NEXT_CURSOR,
    });
    const lstat = vi.fn(async (path: string) => {
      if (path === missing.path) return null;
      if (path === symlink.path) return { type: "symlink" };
      return { ...HANDLE, size: 77 };
    });
    vi.mocked(getAgentByName).mockResolvedValue({ lstat } as never);

    const response = await app.request(
      "https://api.example.com/api/workspace/file/shares?limit=3",
      {},
      env,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      shares: [
        {
          id: LISTED_SHARE.id,
          path: LISTED_SHARE.path,
          fileSize: 77,
          createdAt: LISTED_SHARE.createdAt,
        },
      ],
      nextCursor: expect.stringMatching(/^[A-Za-z0-9_-]+$/),
    });
    expect(userData.listWorkspaceFileShares).toHaveBeenCalledOnce();
    expect(userData.revokeWorkspaceFileSharesById).toHaveBeenCalledWith({
      ownerUserId: "share-route-user",
      ids: [missing.id, symlink.id],
    });
  });

  it.each([
    ["limit=0", "invalid zero limit"],
    ["limit=101", "limit above the service maximum"],
    ["limit=1.5", "non-integer limit"],
    ["cursor=not-a-cursor", "malformed cursor"],
  ])("rejects %s (%s)", async (query) => {
    const app = createApp();
    const { env, userData } = createRouteEnv();
    const response = await app.request(
      `https://api.example.com/api/workspace/file/shares?${query}`,
      {},
      env,
    );

    expect(response.status).toBe(400);
    expect(userData.listWorkspaceFileShares).not.toHaveBeenCalled();
  });

  it("returns the same nested DTO and URL from POST", async () => {
    const app = createApp();
    const { env, userData } = createRouteEnv();
    const executionCtx = createExecutionCtx();
    const response = await app.request(
      "https://api.example.com/api/workspace/file/share",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: "/workspace/report.txt" }),
      },
      env,
      executionCtx as unknown as ExecutionContext,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      path: "/workspace/report.txt",
      share: {
        id: SHARE.id,
        url: `https://api.example.com/s/${LOCATOR}/${SHARE.id}/${SHARE.secret}`,
        createdAt: SHARE.createdAt,
      },
    });
    expect(userData.createWorkspaceFileShare).toHaveBeenCalledWith({
      ownerUserId: "share-route-user",
      path: "/workspace/report.txt",
    });
    expect(userData.getWorkspaceFileShare).toHaveBeenCalledOnce();
    expect(broadcastToUser).toHaveBeenCalledWith(
      env.UserData,
      "share-route-user",
      {
        type: "workspace.file-share-changed",
        path: "/workspace/report.txt",
      },
    );
    expect(executionCtx.waitUntil).toHaveBeenCalledOnce();
  });

  it.each(["GET", "POST"])(
    "revokes a stale path grant when %s finds a symlink",
    async (method) => {
      const app = createApp();
      const { env, userData } = createRouteEnv();
      const lstat = vi.fn(async () => ({ type: "symlink" }));
      vi.mocked(getAgentByName).mockResolvedValue({
        lstat,
      } as never);

      const response = await app.request(
        method === "GET"
          ? "https://api.example.com/api/workspace/file/share?path=%2Fworkspace%2Freport.txt"
          : "https://api.example.com/api/workspace/file/share",
        method === "GET"
          ? {}
          : {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ path: "/workspace/report.txt" }),
            },
        env,
      );

      expect(response.status).toBe(404);
      expect(userData.getWorkspaceFileShare).toHaveBeenCalledWith({
        ownerUserId: "share-route-user",
        path: "/workspace/report.txt",
      });
      expect(userData.revokeWorkspaceFileShare).toHaveBeenCalledWith({
        ownerUserId: "share-route-user",
        id: SHARE.id,
      });
      expect(userData.revokeWorkspaceFileShares).not.toHaveBeenCalled();
      expect(userData.createWorkspaceFileShare).not.toHaveBeenCalled();
      expect(broadcastToUser).not.toHaveBeenCalled();
      expect(
        userData.getWorkspaceFileShare.mock.invocationCallOrder[0],
      ).toBeLessThan(lstat.mock.invocationCallOrder[0]!);
    },
  );

  it("does not revoke a concurrent replacement when a missing path is detected", async () => {
    const app = createApp();
    const { env, userData } = createRouteEnv();
    const observedShare = {
      ...SHARE,
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    };
    const replacementId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    let activeShareId = observedShare.id;
    userData.getWorkspaceFileShare.mockResolvedValue(observedShare);
    userData.revokeWorkspaceFileShare.mockImplementation(async ({ id }) => {
      if (id === activeShareId) activeShareId = "";
    });
    const lstat = vi.fn(async () => {
      activeShareId = replacementId;
      return null;
    });
    vi.mocked(getAgentByName).mockResolvedValue({ lstat } as never);

    const response = await app.request(
      "https://api.example.com/api/workspace/file/share?path=%2Fworkspace%2Freport.txt",
      {},
      env,
    );

    expect(response.status).toBe(404);
    expect(userData.getWorkspaceFileShare).toHaveBeenCalledOnce();
    expect(userData.revokeWorkspaceFileShare).toHaveBeenCalledWith({
      ownerUserId: "share-route-user",
      id: observedShare.id,
    });
    expect(userData.revokeWorkspaceFileShares).not.toHaveBeenCalled();
    expect(activeShareId).toBe(replacementId);
  });

  it("does not revoke a grant when lstat fails", async () => {
    const app = createApp();
    const { env, userData } = createRouteEnv();
    vi.mocked(getAgentByName).mockResolvedValue({
      lstat: vi.fn(async () => {
        throw new Error("workspace unavailable");
      }),
    } as never);

    const response = await app.request(
      "https://api.example.com/api/workspace/file/share?path=%2Fworkspace%2Freport.txt",
      {},
      env,
    );

    expect(response.status).toBe(500);
    expect(userData.revokeWorkspaceFileShares).not.toHaveBeenCalled();
    expect(userData.revokeWorkspaceFileShare).not.toHaveBeenCalled();
  });

  it("revokes the newly created id when the path becomes a symlink", async () => {
    const app = createApp();
    const { env, userData } = createRouteEnv();
    vi.mocked(getAgentByName).mockResolvedValue({
      lstat: vi
        .fn()
        .mockResolvedValueOnce(HANDLE)
        .mockResolvedValueOnce({ type: "symlink" }),
    } as never);

    const response = await app.request(
      "https://api.example.com/api/workspace/file/share",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: "/workspace/report.txt" }),
      },
      env,
    );

    expect(response.status).toBe(409);
    expect(userData.revokeWorkspaceFileShare).toHaveBeenCalledWith({
      ownerUserId: "share-route-user",
      id: SHARE.id,
    });
    expect(broadcastToUser).not.toHaveBeenCalled();
  });

  it("still returns 409 when cleanup of a new stale grant fails", async () => {
    const app = createApp();
    const { env, userData } = createRouteEnv();
    userData.revokeWorkspaceFileShare.mockRejectedValue(
      new Error("cleanup unavailable"),
    );
    vi.mocked(getAgentByName).mockResolvedValue({
      lstat: vi.fn().mockResolvedValueOnce(HANDLE).mockResolvedValueOnce(null),
    } as never);

    const response = await app.request(
      "https://api.example.com/api/workspace/file/share",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: "/workspace/report.txt" }),
      },
      env,
    );

    expect(response.status).toBe(409);
    expect(userData.revokeWorkspaceFileShare).toHaveBeenCalledOnce();
    expect(broadcastToUser).not.toHaveBeenCalled();
  });

  it("does not revoke when the post-create lstat fails", async () => {
    const app = createApp();
    const { env, userData } = createRouteEnv();
    vi.mocked(getAgentByName).mockResolvedValue({
      lstat: vi
        .fn()
        .mockResolvedValueOnce(HANDLE)
        .mockRejectedValueOnce(new Error("workspace unavailable")),
    } as never);

    const response = await app.request(
      "https://api.example.com/api/workspace/file/share",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: "/workspace/report.txt" }),
      },
      env,
    );

    expect(response.status).toBe(500);
    expect(userData.createWorkspaceFileShare).toHaveBeenCalledOnce();
    expect(userData.revokeWorkspaceFileShare).not.toHaveBeenCalled();
    expect(broadcastToUser).not.toHaveBeenCalled();
  });

  it("keeps the path grant when the regular file changes after creation", async () => {
    const app = createApp();
    const { env, userData } = createRouteEnv();
    const executionCtx = createExecutionCtx();
    vi.mocked(getAgentByName).mockResolvedValue({
      lstat: vi
        .fn()
        .mockResolvedValueOnce(HANDLE)
        .mockResolvedValueOnce({
          ...HANDLE,
          size: HANDLE.size + 1,
          updatedAt: HANDLE.updatedAt + 1,
        }),
    } as never);

    const response = await app.request(
      "https://api.example.com/api/workspace/file/share",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: "/workspace/report.txt" }),
      },
      env,
      executionCtx as unknown as ExecutionContext,
    );

    expect(response.status).toBe(200);
    expect(userData.revokeWorkspaceFileShare).not.toHaveBeenCalled();
    expect(broadcastToUser).toHaveBeenCalledOnce();
  });

  it("rejects NUL in a path revoke before calling UserData", async () => {
    const app = createApp();
    const { env, userData } = createRouteEnv();

    const response = await app.request(
      "https://api.example.com/api/workspace/file/share",
      {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: "/report\u0000.txt" }),
      },
      env,
    );

    expect(response.status).toBe(400);
    expect(userData.revokeWorkspaceFileShares).not.toHaveBeenCalled();
    expect(userData.revokeWorkspaceFileShare).not.toHaveBeenCalled();
    expect(broadcastToUser).not.toHaveBeenCalled();
  });

  it("broadcasts the path after stopping sharing by path", async () => {
    const app = createApp();
    const { env, userData } = createRouteEnv();
    const executionCtx = createExecutionCtx();

    const response = await app.request(
      "https://api.example.com/api/workspace/file/share",
      {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: "/workspace/report.txt" }),
      },
      env,
      executionCtx as unknown as ExecutionContext,
    );

    expect(response.status).toBe(200);
    expect(userData.revokeWorkspaceFileShares).toHaveBeenCalledWith({
      ownerUserId: "share-route-user",
      path: "/workspace/report.txt",
    });
    expect(broadcastToUser).toHaveBeenCalledWith(
      env.UserData,
      "share-route-user",
      {
        type: "workspace.file-share-changed",
        path: "/workspace/report.txt",
      },
    );
    expect(executionCtx.waitUntil).toHaveBeenCalledOnce();
  });

  it("broadcasts a global refresh after stopping sharing by id", async () => {
    const app = createApp();
    const { env, userData } = createRouteEnv();
    const executionCtx = createExecutionCtx();

    const response = await app.request(
      "https://api.example.com/api/workspace/file/share",
      {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: SHARE.id }),
      },
      env,
      executionCtx as unknown as ExecutionContext,
    );

    expect(response.status).toBe(200);
    expect(userData.revokeWorkspaceFileShare).toHaveBeenCalledWith({
      ownerUserId: "share-route-user",
      id: SHARE.id,
    });
    expect(broadcastToUser).toHaveBeenCalledWith(
      env.UserData,
      "share-route-user",
      {
        type: "workspace.file-share-changed",
      },
    );
    expect(executionCtx.waitUntil).toHaveBeenCalledOnce();
  });
});
