import { getAgentByName } from "agents";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import {
  deriveWorkspaceFileShareSecret,
  type ResolvedWorkspaceFileShare,
} from "../src/services/workspace-file-share";
import { workspaceSharesRouter } from "../src/routes/workspace-shares";

vi.mock("agents", () => ({ getAgentByName: vi.fn() }));

const SIGNING_KEY = "test-workspace-share-signing-key-at-least-32-chars";
const LOCATOR = "a".repeat(64);
const SHARE_ID = "12345678-1234-4123-8123-123456789abc";

function signedSecret(): Promise<string> {
  return deriveWorkspaceFileShareSecret(SIGNING_KEY, LOCATOR, SHARE_ID);
}

function createEnv() {
  const resolveWorkspaceFileShare = vi.fn(
    async (): Promise<ResolvedWorkspaceFileShare | null> => null,
  );
  const revokeWorkspaceFileShare = vi.fn(async () => true);
  const userData = { resolveWorkspaceFileShare, revokeWorkspaceFileShare };
  const namespace = {
    idFromString: vi.fn(() => ({}) as DurableObjectId),
    get: vi.fn(() => userData),
  };
  return {
    env: {
      IS_DEV: "1",
      WORKSPACE_SHARE_SIGNING_KEY: SIGNING_KEY,
      UserData: namespace,
    } as unknown as Env,
    namespace,
    resolveWorkspaceFileShare,
    revokeWorkspaceFileShare,
  };
}

function mockSharedFile(
  resolveWorkspaceFileShare: ReturnType<
    typeof createEnv
  >["resolveWorkspaceFileShare"],
  input: { bytes: Uint8Array; mimeType: string; path: string },
) {
  const handle = {
    size: input.bytes.byteLength,
    mimeType: input.mimeType,
    updatedAt: 1,
    r2Key: null,
  };
  const workspace = {
    lstat: vi.fn(async () => ({ ...handle, type: "file" as const })),
    fileHandle: vi.fn(async () => handle),
    readFileStream: vi.fn(
      async () =>
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(input.bytes);
            controller.close();
          },
        }),
    ),
  };
  vi.mocked(getAgentByName).mockResolvedValue(workspace as never);
  resolveWorkspaceFileShare.mockResolvedValue({
    ownerUserId: "user-1",
    path: input.path,
  });
  return workspace;
}

function createApp(): Hono<{ Bindings: Env }> {
  const app = new Hono<{ Bindings: Env }>();
  app.route("/s", workspaceSharesRouter);
  return app;
}

describe("workspace share public route", () => {
  it("rejects an invalid MAC before touching a Durable Object", async () => {
    const app = createApp();
    const { env, namespace } = createEnv();
    const invalidSecret = "A".repeat(43);
    const response = await app.request(
      `/s/${LOCATOR}/${SHARE_ID}/${invalidSecret}`,
      {},
      env,
    );

    expect(response.status).toBe(404);
    expect(response.headers.get("Content-Type")).toBe(
      "text/html; charset=utf-8",
    );
    expect(response.headers.get("Content-Language")).toBe("en");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(response.headers.get("X-Robots-Tag")).toContain("noindex");
    const csp = response.headers.get("Content-Security-Policy");
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'none'");
    expect(csp).toContain("style-src 'unsafe-inline'");
    expect(csp).toContain("img-src 'self'");
    const html = await response.text();
    expect(html).toContain("This shared file is unavailable");
    expect(html).toContain(
      '<link rel="icon" type="image/svg+xml" href="/logo.svg">',
    );
    expect(html).toContain('<img class="mark" src="/logo.svg" alt="">');
    expect(html).not.toContain(LOCATOR);
    expect(html).not.toContain(SHARE_ID);
    expect(html).not.toContain(invalidSecret);
    expect(namespace.idFromString).not.toHaveBeenCalled();
    expect(namespace.get).not.toHaveBeenCalled();
  });

  it("resolves a valid MAC through the UserData object", async () => {
    const app = createApp();
    const { env, namespace, resolveWorkspaceFileShare } = createEnv();
    const secret = await signedSecret();
    const response = await app.request(
      `/s/${LOCATOR}/${SHARE_ID}/${secret}`,
      {},
      env,
    );

    expect(response.status).toBe(404);
    expect(namespace.idFromString).toHaveBeenCalledWith(LOCATOR);
    expect(namespace.get).toHaveBeenCalledOnce();
    expect(resolveWorkspaceFileShare).toHaveBeenCalledWith({
      id: SHARE_ID,
      secret,
    });
    expect(await response.text()).toContain(
      "This shared file is unavailable",
    );
  });

  it("uses the not-found page when the shared file no longer exists", async () => {
    const app = createApp();
    const { env, resolveWorkspaceFileShare, revokeWorkspaceFileShare } =
      createEnv();
    const secret = await signedSecret();
    const missingPath = "/Reports/deleted.pdf";
    resolveWorkspaceFileShare.mockResolvedValue({
      ownerUserId: "user-1",
      path: missingPath,
    });
    vi.mocked(getAgentByName).mockResolvedValue({
      lstat: vi.fn(async () => null),
    } as never);

    const response = await app.request(
      `/s/${LOCATOR}/${SHARE_ID}/${secret}`,
      {},
      env,
    );

    expect(response.status).toBe(404);
    const html = await response.text();
    expect(html).toContain("This shared file is unavailable");
    expect(html).not.toContain(missingPath);
    expect(revokeWorkspaceFileShare).toHaveBeenCalledWith({
      ownerUserId: "user-1",
      id: SHARE_ID,
    });
  });

  it("revokes the exact grant when the shared path becomes a symlink", async () => {
    const app = createApp();
    const { env, resolveWorkspaceFileShare, revokeWorkspaceFileShare } =
      createEnv();
    const secret = await signedSecret();
    resolveWorkspaceFileShare.mockResolvedValue({
      ownerUserId: "user-1",
      path: "/shortcut.txt",
    });
    const fileHandle = vi.fn();
    vi.mocked(getAgentByName).mockResolvedValue({
      lstat: vi.fn(async () => ({ type: "symlink" })),
      fileHandle,
    } as never);

    const response = await app.request(
      `/s/${LOCATOR}/${SHARE_ID}/${secret}`,
      {},
      env,
    );

    expect(response.status).toBe(404);
    expect(fileHandle).not.toHaveBeenCalled();
    expect(revokeWorkspaceFileShare).toHaveBeenCalledWith({
      ownerUserId: "user-1",
      id: SHARE_ID,
    });
  });

  it("keeps the grant when lstat fails transiently", async () => {
    const app = createApp();
    const { env, resolveWorkspaceFileShare, revokeWorkspaceFileShare } =
      createEnv();
    const secret = await signedSecret();
    resolveWorkspaceFileShare.mockResolvedValue({
      ownerUserId: "user-1",
      path: "/report.txt",
    });
    vi.mocked(getAgentByName).mockResolvedValue({
      lstat: vi.fn(async () => {
        throw new Error("workspace unavailable");
      }),
    } as never);

    const response = await app.request(
      `/s/${LOCATOR}/${SHARE_ID}/${secret}`,
      {},
      env,
    );

    expect(response.status).toBe(500);
    expect(revokeWorkspaceFileShare).not.toHaveBeenCalled();
  });

  it("keeps the grant when fileHandle transiently returns null", async () => {
    const app = createApp();
    const { env, resolveWorkspaceFileShare, revokeWorkspaceFileShare } =
      createEnv();
    const secret = await signedSecret();
    resolveWorkspaceFileShare.mockResolvedValue({
      ownerUserId: "user-1",
      path: "/report.txt",
    });
    const stat = {
      type: "file",
      size: 42,
      updatedAt: 1,
      mimeType: "text/plain",
    };
    const lstat = vi.fn(async () => stat);
    vi.mocked(getAgentByName).mockResolvedValue({
      lstat,
      fileHandle: vi.fn(async () => null),
    } as never);

    const response = await app.request(
      `/s/${LOCATOR}/${SHARE_ID}/${secret}`,
      {},
      env,
    );

    expect(response.status).toBe(500);
    expect(lstat).toHaveBeenCalledTimes(2);
    expect(revokeWorkspaceFileShare).not.toHaveBeenCalled();
  });

  it("keeps the grant when fileHandle null cannot be re-checked", async () => {
    const app = createApp();
    const { env, resolveWorkspaceFileShare, revokeWorkspaceFileShare } =
      createEnv();
    const secret = await signedSecret();
    resolveWorkspaceFileShare.mockResolvedValue({
      ownerUserId: "user-1",
      path: "/report.txt",
    });
    vi.mocked(getAgentByName).mockResolvedValue({
      lstat: vi
        .fn()
        .mockResolvedValueOnce({
          type: "file",
          size: 42,
          updatedAt: 1,
          mimeType: "text/plain",
        })
        .mockRejectedValueOnce(new Error("workspace unavailable")),
      fileHandle: vi.fn(async () => null),
    } as never);

    const response = await app.request(
      `/s/${LOCATOR}/${SHARE_ID}/${secret}`,
      {},
      env,
    );

    expect(response.status).toBe(500);
    expect(revokeWorkspaceFileShare).not.toHaveBeenCalled();
  });

  it("revokes the grant when fileHandle null is confirmed as a symlink", async () => {
    const app = createApp();
    const { env, resolveWorkspaceFileShare, revokeWorkspaceFileShare } =
      createEnv();
    const secret = await signedSecret();
    resolveWorkspaceFileShare.mockResolvedValue({
      ownerUserId: "user-1",
      path: "/report.txt",
    });
    vi.mocked(getAgentByName).mockResolvedValue({
      lstat: vi
        .fn()
        .mockResolvedValueOnce({
          type: "file",
          size: 42,
          updatedAt: 1,
          mimeType: "text/plain",
        })
        .mockResolvedValueOnce({ type: "symlink" }),
      fileHandle: vi.fn(async () => null),
    } as never);

    const response = await app.request(
      `/s/${LOCATOR}/${SHARE_ID}/${secret}`,
      {},
      env,
    );

    expect(response.status).toBe(404);
    expect(revokeWorkspaceFileShare).toHaveBeenCalledWith({
      ownerUserId: "user-1",
      id: SHARE_ID,
    });
  });

  it("keeps the grant when the file stream transiently returns null", async () => {
    const app = createApp();
    const { env, resolveWorkspaceFileShare, revokeWorkspaceFileShare } =
      createEnv();
    const secret = await signedSecret();
    resolveWorkspaceFileShare.mockResolvedValue({
      ownerUserId: "user-1",
      path: "/report.txt",
    });
    const handle = {
      size: 42,
      updatedAt: 1,
      mimeType: "text/plain",
      r2Key: null,
    };
    const lstat = vi.fn(async () => ({ ...handle, type: "file" }));
    vi.mocked(getAgentByName).mockResolvedValue({
      lstat,
      fileHandle: vi.fn(async () => handle),
      readFileStream: vi.fn(async () => null),
    } as never);

    const response = await app.request(
      `/s/${LOCATOR}/${SHARE_ID}/${secret}`,
      {},
      env,
    );

    expect(response.status).toBe(500);
    expect(lstat).toHaveBeenCalledTimes(2);
    expect(revokeWorkspaceFileShare).not.toHaveBeenCalled();
  });

  it("keeps the grant when a null stream cannot be re-checked", async () => {
    const app = createApp();
    const { env, resolveWorkspaceFileShare, revokeWorkspaceFileShare } =
      createEnv();
    const secret = await signedSecret();
    const handle = {
      size: 42,
      updatedAt: 1,
      mimeType: "text/plain",
      r2Key: null,
    };
    resolveWorkspaceFileShare.mockResolvedValue({
      ownerUserId: "user-1",
      path: "/report.txt",
    });
    vi.mocked(getAgentByName).mockResolvedValue({
      lstat: vi
        .fn()
        .mockResolvedValueOnce({ ...handle, type: "file" })
        .mockRejectedValueOnce(new Error("workspace unavailable")),
      fileHandle: vi.fn(async () => handle),
      readFileStream: vi.fn(async () => null),
    } as never);

    const response = await app.request(
      `/s/${LOCATOR}/${SHARE_ID}/${secret}`,
      {},
      env,
    );

    expect(response.status).toBe(500);
    expect(revokeWorkspaceFileShare).not.toHaveBeenCalled();
  });

  it("revokes the grant when a null stream is confirmed as missing", async () => {
    const app = createApp();
    const { env, resolveWorkspaceFileShare, revokeWorkspaceFileShare } =
      createEnv();
    const secret = await signedSecret();
    const handle = {
      size: 42,
      updatedAt: 1,
      mimeType: "text/plain",
      r2Key: null,
    };
    resolveWorkspaceFileShare.mockResolvedValue({
      ownerUserId: "user-1",
      path: "/report.txt",
    });
    vi.mocked(getAgentByName).mockResolvedValue({
      lstat: vi
        .fn()
        .mockResolvedValueOnce({ ...handle, type: "file" })
        .mockResolvedValueOnce(null),
      fileHandle: vi.fn(async () => handle),
      readFileStream: vi.fn(async () => null),
    } as never);

    const response = await app.request(
      `/s/${LOCATOR}/${SHARE_ID}/${secret}`,
      {},
      env,
    );

    expect(response.status).toBe(404);
    expect(revokeWorkspaceFileShare).toHaveBeenCalledWith({
      ownerUserId: "user-1",
      id: SHARE_ID,
    });
  });

  it("still returns the branded 404 when stale-grant cleanup fails", async () => {
    const app = createApp();
    const { env, resolveWorkspaceFileShare, revokeWorkspaceFileShare } =
      createEnv();
    const secret = await signedSecret();
    resolveWorkspaceFileShare.mockResolvedValue({
      ownerUserId: "user-1",
      path: "/missing.txt",
    });
    revokeWorkspaceFileShare.mockRejectedValue(new Error("cleanup unavailable"));
    vi.mocked(getAgentByName).mockResolvedValue({
      lstat: vi.fn(async () => null),
    } as never);

    const response = await app.request(
      `/s/${LOCATOR}/${SHARE_ID}/${secret}`,
      {},
      env,
    );

    expect(response.status).toBe(404);
    expect(await response.text()).toContain(
      "This shared file is unavailable",
    );
    expect(revokeWorkspaceFileShare).toHaveBeenCalledOnce();
  });

  it("re-checks that the grant is active before returning a response", async () => {
    const app = createApp();
    const { env, resolveWorkspaceFileShare } = createEnv();
    const secret = await signedSecret();
    const grant = { ownerUserId: "user-1", path: "/report.pdf" };
    mockSharedFile(resolveWorkspaceFileShare, {
      bytes: new TextEncoder().encode("%PDF"),
      mimeType: "application/pdf",
      path: grant.path,
    });
    resolveWorkspaceFileShare
      .mockReset()
      .mockResolvedValueOnce(grant)
      .mockResolvedValueOnce(null);

    const response = await app.request(
      `/s/${LOCATOR}/${SHARE_ID}/${secret}`,
      { method: "HEAD" },
      env,
    );

    expect(response.status).toBe(404);
    expect(resolveWorkspaceFileShare).toHaveBeenCalledTimes(2);
  });

  it("cancels the stream and revokes the grant if the path becomes a symlink", async () => {
    const app = createApp();
    const { env, resolveWorkspaceFileShare, revokeWorkspaceFileShare } =
      createEnv();
    const secret = await signedSecret();
    const handle = {
      size: 4,
      mimeType: "text/plain",
      updatedAt: 1,
      r2Key: null,
    };
    resolveWorkspaceFileShare.mockResolvedValue({
      ownerUserId: "user-1",
      path: "/report.txt",
    });
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({ cancel });
    vi.mocked(getAgentByName).mockResolvedValue({
      lstat: vi
        .fn()
        .mockResolvedValueOnce({ ...handle, type: "file" })
        .mockResolvedValueOnce({ type: "symlink" }),
      fileHandle: vi.fn(async () => handle),
      readFileStream: vi.fn(async () => stream),
    } as never);

    const response = await app.request(
      `/s/${LOCATOR}/${SHARE_ID}/${secret}`,
      {},
      env,
    );

    expect(response.status).toBe(404);
    expect(cancel).toHaveBeenCalledOnce();
    expect(revokeWorkspaceFileShare).toHaveBeenCalledWith({
      ownerUserId: "user-1",
      id: SHARE_ID,
    });
  });

  it("returns a conflict without revoking when the file changes mid-request", async () => {
    const app = createApp();
    const { env, resolveWorkspaceFileShare, revokeWorkspaceFileShare } =
      createEnv();
    const secret = await signedSecret();
    const handle = {
      size: 4,
      mimeType: "text/plain",
      updatedAt: 1,
      r2Key: null,
    };
    resolveWorkspaceFileShare.mockResolvedValue({
      ownerUserId: "user-1",
      path: "/report.txt",
    });
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({ cancel });
    vi.mocked(getAgentByName).mockResolvedValue({
      lstat: vi
        .fn()
        .mockResolvedValueOnce({ ...handle, type: "file" })
        .mockResolvedValueOnce({
          ...handle,
          type: "file",
          size: handle.size + 1,
          updatedAt: handle.updatedAt + 1,
        }),
      fileHandle: vi.fn(async () => handle),
      readFileStream: vi.fn(async () => stream),
    } as never);

    const response = await app.request(
      `/s/${LOCATOR}/${SHARE_ID}/${secret}`,
      {},
      env,
    );

    expect(response.status).toBe(409);
    expect(cancel).toHaveBeenCalledOnce();
    expect(revokeWorkspaceFileShare).not.toHaveBeenCalled();
  });

  it("localizes the not-found page without exposing share details", async () => {
    const app = createApp();
    const { env } = createEnv();
    const invalidSecret = "A".repeat(43);
    const response = await app.request(
      `/s/${LOCATOR}/${SHARE_ID}/${invalidSecret}`,
      { headers: { "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8" } },
      env,
    );

    expect(response.status).toBe(404);
    expect(response.headers.get("Content-Language")).toBe("zh-CN");
    expect(response.headers.get("Vary")).toBe("Accept-Language");
    const html = await response.text();
    expect(html).toContain("分享内容不可用");
    expect(html).toContain("分享者已停止分享此文件");
    expect(html).not.toContain(LOCATOR);
    expect(html).not.toContain(SHARE_ID);
    expect(html).not.toContain(invalidSecret);
  });

  it("returns the not-found page headers without a body for HEAD", async () => {
    const app = createApp();
    const { env, namespace } = createEnv();
    const response = await app.request(
      `/s/${LOCATOR}/${SHARE_ID}/${"A".repeat(43)}`,
      { method: "HEAD" },
      env,
    );

    expect(response.status).toBe(404);
    expect(response.headers.get("Content-Type")).toBe(
      "text/html; charset=utf-8",
    );
    expect(Number(response.headers.get("Content-Length"))).toBeGreaterThan(0);
    expect((await response.arrayBuffer()).byteLength).toBe(0);
    expect(namespace.idFromString).not.toHaveBeenCalled();
  });

  it("uses the same page for malformed share paths", async () => {
    const app = createApp();
    const { env } = createEnv();
    const response = await app.request("/s/not-a-share-link", {}, env);

    expect(response.status).toBe(404);
    expect(response.headers.get("Content-Type")).toBe(
      "text/html; charset=utf-8",
    );
    expect(await response.text()).toContain(
      "This shared file is unavailable",
    );
  });

  it("renders shared HTML inline under a restrictive CSP", async () => {
    const app = createApp();
    const { env, resolveWorkspaceFileShare } = createEnv();
    const secret = await signedSecret();
    const bytes = new TextEncoder().encode(
      `<!doctype html>
       <meta name="referrer" content="unsafe-url">
       <meta http-equiv="refresh" content="0;url=https://evil.example">
       <style>body{color:green}</style>
       <h1 onclick="throw new Error()">Preview</h1>
       <a href="https://example.com" ping="https://evil.example" referrerpolicy="unsafe-url">Open</a>
       <script>throw new Error()</script>`,
    );
    mockSharedFile(resolveWorkspaceFileShare, {
      bytes,
      mimeType: "text/plain",
      path: "/Reports/季度报告.html",
    });

    const response = await app.request(
      `/s/${LOCATOR}/${SHARE_ID}/${secret}`,
      { headers: { Range: "bytes=0-9" } },
      env,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Disposition")).toBe(
      `inline; filename="____.html"; filename*=UTF-8''%E5%AD%A3%E5%BA%A6%E6%8A%A5%E5%91%8A.html`,
    );
    expect(response.headers.get("Content-Type")).toBe(
      "text/html; charset=utf-8",
    );
    expect(response.headers.get("Accept-Ranges")).toBe("none");
    expect(response.headers.get("Content-Length")).toBeNull();
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const csp = response.headers.get("Content-Security-Policy");
    expect(csp).toContain("sandbox");
    expect(csp).toContain("script-src 'none'");
    expect(csp).toContain("style-src 'unsafe-inline'");
    expect(csp).toContain("img-src data:");
    expect(csp).toContain("form-action 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    const html = await response.text();
    expect(html).toContain("<style>body{color:green}</style>");
    expect(html).toContain("<h1>Preview</h1>");
    expect(html).toContain('referrerpolicy="no-referrer"');
    expect(html).toContain('rel="noreferrer noopener"');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("http-equiv");
    expect(html).not.toContain('name="referrer"');
    expect(html).not.toContain("onclick");
    expect(html).not.toContain(" ping=");
  });

  it("does not sandbox passive PDF responses", async () => {
    const app = createApp();
    const { env, resolveWorkspaceFileShare } = createEnv();
    const secret = await signedSecret();
    const workspace = mockSharedFile(resolveWorkspaceFileShare, {
      bytes: new TextEncoder().encode("%PDF"),
      mimeType: "application/octet-stream",
      path: "/Reports/report.pdf",
    });

    const response = await app.request(
      `/s/${LOCATOR}/${SHARE_ID}/${secret}`,
      { method: "HEAD" },
      env,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/pdf");
    const csp = response.headers.get("Content-Security-Policy");
    expect(csp).not.toContain("sandbox");
    expect(csp).not.toContain("default-src");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("unsafe-inline");
    expect(workspace.readFileStream).not.toHaveBeenCalled();
    expect((await response.arrayBuffer()).byteLength).toBe(0);
  });

  it("does not emit an ETag and ignores Range when If-Range is present", async () => {
    const app = createApp();
    const { env, resolveWorkspaceFileShare } = createEnv();
    const secret = await signedSecret();
    const bytes = new TextEncoder().encode("0123456789");
    mockSharedFile(resolveWorkspaceFileShare, {
      bytes,
      mimeType: "text/plain",
      path: "/report.txt",
    });

    const response = await app.request(
      `/s/${LOCATOR}/${SHARE_ID}/${secret}`,
      {
        headers: {
          Range: "bytes=0-1",
          "If-Range": '"obsolete-validator"',
        },
      },
      env,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("ETag")).toBeNull();
    expect(response.headers.get("Content-Range")).toBeNull();
    expect(response.headers.get("Content-Length")).toBe(String(bytes.length));
    expect(await response.text()).toBe("0123456789");
  });

  it("still supports ordinary byte ranges without an ETag", async () => {
    const app = createApp();
    const { env, resolveWorkspaceFileShare } = createEnv();
    const secret = await signedSecret();
    mockSharedFile(resolveWorkspaceFileShare, {
      bytes: new TextEncoder().encode("0123456789"),
      mimeType: "text/plain",
      path: "/report.txt",
    });

    const response = await app.request(
      `/s/${LOCATOR}/${SHARE_ID}/${secret}`,
      { headers: { Range: "bytes=2-4" } },
      env,
    );

    expect(response.status).toBe(206);
    expect(response.headers.get("ETag")).toBeNull();
    expect(response.headers.get("Content-Range")).toBe("bytes 2-4/10");
    expect(response.headers.get("Content-Length")).toBe("3");
    expect(await response.text()).toBe("234");
  });
});
