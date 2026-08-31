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
  const userData = { resolveWorkspaceFileShare };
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
  };
}

function mockSharedFile(
  resolveWorkspaceFileShare: ReturnType<
    typeof createEnv
  >["resolveWorkspaceFileShare"],
  input: { bytes: Uint8Array; mimeType: string; path: string },
) {
  const revision = "87654321-4321-4321-8321-cba987654321";
  const handle = {
    size: input.bytes.byteLength,
    mimeType: input.mimeType,
    updatedAt: 1,
    r2Key: null,
    revision,
  };
  const workspace = {
    shareableFileHandle: vi.fn(async () => handle),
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
    fileSize: handle.size,
    fileUpdatedAt: handle.updatedAt,
    fileRevision: revision,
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
    const response = await app.request(
      `/s/${LOCATOR}/${SHARE_ID}/${"A".repeat(43)}`,
      {},
      env,
    );

    expect(response.status).toBe(404);
    expect(response.headers.get("Content-Security-Policy")).not.toContain(
      "unsafe-inline",
    );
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
});
