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
  path: "/report.txt",
  fileSize: 42,
  createdAt: SHARE.createdAt,
};
const NEXT_CURSOR = {
  createdAt: "2026-08-29T12:00:00.000Z",
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};
const HANDLE = {
  size: 42,
  updatedAt: 123,
  revision: "87654321-4321-4321-8321-cba987654321",
  mimeType: "text/plain",
  r2Key: null,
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
      nextCursor: NEXT_CURSOR,
    })),
    revokeWorkspaceFileShare: vi.fn(async () => undefined),
    revokeWorkspaceFileShares: vi.fn(async () => undefined),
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
      shareableFileHandle: vi.fn(async () => HANDLE),
    } as never);
  });

  it("returns the stable existing URL from GET", async () => {
    const app = createApp();
    const { env, userData } = createRouteEnv();
    const response = await app.request(
      "https://api.example.com/api/workspace/file/share?path=%2Freport.txt",
      {},
      env,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      path: "/report.txt",
      share: {
        id: SHARE.id,
        url: `https://api.example.com/s/${LOCATOR}/${SHARE.id}/${SHARE.secret}`,
        createdAt: SHARE.createdAt,
      },
    });
    expect(userData.getWorkspaceFileShare).toHaveBeenCalledWith({
      ownerUserId: "share-route-user",
      path: "/report.txt",
      fileSize: HANDLE.size,
      fileUpdatedAt: HANDLE.updatedAt,
      fileRevision: HANDLE.revision,
    });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("lists active share metadata with an opaque keyset cursor", async () => {
    const app = createApp();
    const { env, userData } = createRouteEnv();
    const response = await app.request(
      "https://api.example.com/api/workspace/file/shares",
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
          fileSize: LISTED_SHARE.fileSize,
          createdAt: SHARE.createdAt,
        },
      ],
      nextCursor: expect.stringMatching(/^[A-Za-z0-9_-]+$/),
    });
    expect(JSON.stringify(body)).not.toContain(SHARE.secret);
    expect(body.shares[0]).not.toHaveProperty("url");
    expect(userData.listWorkspaceFileShares).toHaveBeenNthCalledWith(1, {
      ownerUserId: "share-route-user",
      limit: 50,
    });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("cloudflare-cdn-cache-control")).toBe(
      "no-store",
    );

    const nextResponse = await app.request(
      `https://api.example.com/api/workspace/file/shares?limit=25&cursor=${body.nextCursor}`,
      {},
      env,
    );
    expect(nextResponse.status).toBe(200);
    expect(userData.listWorkspaceFileShares).toHaveBeenNthCalledWith(2, {
      ownerUserId: "share-route-user",
      limit: 25,
      cursor: NEXT_CURSOR,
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
    const { env } = createRouteEnv();
    const executionCtx = createExecutionCtx();
    const response = await app.request(
      "https://api.example.com/api/workspace/file/share",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: "/report.txt" }),
      },
      env,
      executionCtx as unknown as ExecutionContext,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      path: "/report.txt",
      share: {
        id: SHARE.id,
        url: `https://api.example.com/s/${LOCATOR}/${SHARE.id}/${SHARE.secret}`,
        createdAt: SHARE.createdAt,
      },
    });
    expect(broadcastToUser).toHaveBeenCalledWith(
      env.UserData,
      "share-route-user",
      {
        type: "workspace.file-share-changed",
        path: "/report.txt",
      },
    );
    expect(executionCtx.waitUntil).toHaveBeenCalledOnce();
  });

  it("replaces only the conflicting row after confirming the file revision", async () => {
    const app = createApp();
    const { env, userData } = createRouteEnv();
    const executionCtx = createExecutionCtx();
    userData.createWorkspaceFileShare
      .mockResolvedValueOnce({
        conflict: true,
        activeShareId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      })
      .mockResolvedValueOnce(SHARE);

    const response = await app.request(
      "https://api.example.com/api/workspace/file/share",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: "/report.txt" }),
      },
      env,
      executionCtx as unknown as ExecutionContext,
    );

    expect(response.status).toBe(200);
    expect(userData.createWorkspaceFileShare).toHaveBeenNthCalledWith(2, {
      ownerUserId: "share-route-user",
      path: "/report.txt",
      fileSize: HANDLE.size,
      fileUpdatedAt: HANDLE.updatedAt,
      fileRevision: HANDLE.revision,
      replaceActiveShareId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    });
  });

  it("does not replace a newer grant when the request handle is stale", async () => {
    const app = createApp();
    const { env, userData } = createRouteEnv();
    userData.createWorkspaceFileShare.mockResolvedValueOnce({
      conflict: true,
      activeShareId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    });
    const changedHandle = {
      ...HANDLE,
      updatedAt: HANDLE.updatedAt + 1,
      revision: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
    };
    vi.mocked(getAgentByName).mockResolvedValue({
      shareableFileHandle: vi
        .fn()
        .mockResolvedValueOnce(HANDLE)
        .mockResolvedValueOnce(changedHandle),
    } as never);

    const response = await app.request(
      "https://api.example.com/api/workspace/file/share",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: "/report.txt" }),
      },
      env,
    );

    expect(response.status).toBe(409);
    expect(userData.createWorkspaceFileShare).toHaveBeenCalledOnce();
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
        body: JSON.stringify({ path: "/report.txt" }),
      },
      env,
      executionCtx as unknown as ExecutionContext,
    );

    expect(response.status).toBe(200);
    expect(userData.revokeWorkspaceFileShares).toHaveBeenCalledWith({
      path: "/report.txt",
    });
    expect(broadcastToUser).toHaveBeenCalledWith(
      env.UserData,
      "share-route-user",
      {
        type: "workspace.file-share-changed",
        path: "/report.txt",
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
