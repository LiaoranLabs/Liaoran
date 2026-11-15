import { FILE_PREVIEW_MAX_BYTES } from "@liaoran/shared/files/file-preview";
import { WORKSPACE_ROOT } from "@liaoran/shared/files/workspace-display";
import { resolveFilePreviewMimeType } from "@liaoran/shared/files/preview-mime";
import {
  WORKSPACE_UPLOAD_CONFLICTS,
  getWorkspacePathShapeViolation,
  type WorkspaceUploadConflict,
} from "@liaoran/shared/files/workspace-upload";
import { getAgentByName } from "agents";
import { Hono, type Context } from "hono";
import { base64UrlDecodeJson, base64UrlEncodeJson } from "../lib/base64url";
import {
  asBillingLimitError,
  billingLimitErrorToHttpResponse,
} from "../lib/billing/errors";
import { broadcastToUser } from "../lib/broadcast";
import {
  EMBEDDABLE_ISOLATION_HEADERS,
  inlineDispositionFor,
} from "../lib/content-disposition";
import { log } from "../lib/log";
import { withAuthedTenantDb } from "../lib/with-auth";
import { removeWorkspacePath } from "../lib/workspace-delete";
import { parseByteRange } from "../lib/workspace-file-stream";
import { normalizeWorkspacePath } from "../lib/workspace-upload-path";
import {
  DEFAULT_WORKSPACE_FILE_SHARE_LIST_LIMIT,
  MAX_WORKSPACE_FILE_SHARE_LIST_LIMIT,
  isWorkspaceFileShareListCursor,
  workspaceSharePath,
  type WorkspaceFileShareListCursor,
} from "../services/workspace-file-share";

export const workspaceRouter = new Hono<{ Bindings: Env }>();

function assertAbsolute(path: string | undefined | null): path is string {
  return typeof path === "string" && path.startsWith("/");
}

workspaceRouter.get("/files", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
    const dir = c.req.query("dir") ?? "/";
    if (!assertAbsolute(dir)) {
      return c.json({ error: "dir must be an absolute path" }, 400);
    }
    const stub = await getAgentByName(c.env.UserWorkspace, db.userId);
    const entries = await stub.readDir(dir);
    return c.json({ dir, entries });
  }),
);

workspaceRouter.get("/file", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
    const path = c.req.query("path");
    if (!assertAbsolute(path)) {
      return c.json({ error: "path must be an absolute path" }, 400);
    }
    const stub = await getAgentByName(c.env.UserWorkspace, db.userId);
    const stat = await stub.stat(path);
    if (!stat) return c.json({ error: "Not found" }, 404);

    const content =
      stat.size > FILE_PREVIEW_MAX_BYTES ? null : await stub.readFile(path);
    return c.json({ path, content, stat });
  }),
);

workspaceRouter.get("/file/bytes", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
    const path = c.req.query("path");
    if (!assertAbsolute(path)) {
      return c.json({ error: "path must be an absolute path" }, 400);
    }
    const stub = await getAgentByName(c.env.UserWorkspace, db.userId);

    const stat = await stub.stat(path).catch(() => null);
    if (stat?.type !== "file") return c.json({ error: "Not found" }, 404);

    const etag = `"v1-${stat.updatedAt}"`;

    if (c.req.header("If-None-Match") === etag) {
      return new Response(null, { status: 304 });
    }

    const ifRange = c.req.header("If-Range");
    const range = parseByteRange(
      ifRange && ifRange !== etag ? null : c.req.header("Range"),
      stat.size,
    );
    if (range === "unsatisfiable") {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${stat.size}` },
      });
    }

    const stream = await stub.readFileStream(path, range ?? undefined);
    if (!stream) return c.json({ error: "Not found" }, 404);

    const mimeType = resolveFilePreviewMimeType(path, stat.mimeType);
    const filename = path.split("/").pop() || "file";
    const disposition = inlineDispositionFor(filename);
    return new Response(stream, {
      status: range ? 206 : 200,
      headers: {
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=60",
        "Content-Disposition": disposition,
        "Content-Type": mimeType,
        "Content-Length": String(range ? range.length : stat.size),
        ETag: etag,

        ...EMBEDDABLE_ISOLATION_HEADERS,
        ...(range
          ? {
              "Content-Range": `bytes ${range.offset}-${
                range.offset + range.length - 1
              }/${stat.size}`,
            }
          : {}),
      },
    });
  }),
);

async function resolveShareTarget(
  c: Context<{ Bindings: Env }>,
  userId: string,
  rawPath: unknown,
) {
  const fail = (error: Response) => ({ ok: false as const, error });
  if (typeof rawPath !== "string" || !assertAbsolute(rawPath)) {
    return fail(c.json({ error: "path must be an absolute path" }, 400));
  }
  if (rawPath.includes("\0")) {
    return fail(c.json({ error: "invalid path" }, 400));
  }
  const path = normalizeWorkspacePath(rawPath);
  if (path === WORKSPACE_ROOT)
    return fail(c.json({ error: "file required" }, 400));

  const userDataId = c.env.UserData.idFromName(userId);
  const userData = c.env.UserData.get(userDataId);
  const shareInput = {
    ownerUserId: userId,
    path,
  };
  const observedShare = await userData.getWorkspaceFileShare(shareInput);
  const workspace = await getAgentByName(c.env.UserWorkspace, userId);
  const stat = await workspace.lstat(path);
  if (!stat || stat.type !== "file") {
    if (observedShare) {
      try {
        await userData.revokeWorkspaceFileShare({
          ownerUserId: userId,
          id: observedShare.id,
        });
      } catch (error) {
        log.warn("workspace-share", "stale path grant cleanup failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return fail(c.json({ error: "Not found" }, 404));
  }

  return {
    ok: true as const,
    path,
    workspace,
    userDataId,
    userData,
    shareInput,
  };
}

function shareDto(
  userDataId: DurableObjectId,
  share: { id: string; secret: string; createdAt: string },
  reqUrl: string,
): { id: string; url: string; createdAt: string } {
  return {
    id: share.id,
    url: new URL(
      workspaceSharePath(userDataId.toString(), share.id, share.secret),
      reqUrl,
    ).toString(),
    createdAt: share.createdAt,
  };
}

function noStoreHeaders(c: Context<{ Bindings: Env }>): void {
  c.header("Cache-Control", "private, no-store");
  c.header("Cloudflare-CDN-Cache-Control", "no-store");
}

const SHARE_LIST_CURSOR_MAX_LENGTH = 256;

function encodeShareListCursor(cursor: WorkspaceFileShareListCursor): string {
  return base64UrlEncodeJson(cursor);
}

function decodeShareListCursor(
  value: string,
): WorkspaceFileShareListCursor | null {
  if (value.length === 0 || value.length > SHARE_LIST_CURSOR_MAX_LENGTH) {
    return null;
  }
  try {
    const parsed = base64UrlDecodeJson(value);
    return isWorkspaceFileShareListCursor(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function parseShareListLimit(value: string | undefined): number | null {
  if (value === undefined) return DEFAULT_WORKSPACE_FILE_SHARE_LIST_LIMIT;
  if (!/^\d+$/.test(value)) return null;
  const limit = Number(value);
  return Number.isSafeInteger(limit) &&
    limit >= 1 &&
    limit <= MAX_WORKSPACE_FILE_SHARE_LIST_LIMIT
    ? limit
    : null;
}

workspaceRouter.post("/file/share", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
    const body = (await c.req.json().catch(() => ({}))) as { path?: unknown };
    const target = await resolveShareTarget(c, db.userId, body.path);
    if (!target.ok) return target.error;
    const { path, workspace, userDataId, userData, shareInput } = target;
    const share = await userData.createWorkspaceFileShare(shareInput);
    const currentStat = await workspace.lstat(path);
    if (!currentStat || currentStat.type !== "file") {
      try {
        await userData.revokeWorkspaceFileShare({
          ownerUserId: db.userId,
          id: share.id,
        });
      } catch (error) {
        log.warn("workspace-share", "new grant cleanup failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
      return c.json({ error: "File changed while sharing" }, 409);
    }
    c.executionCtx.waitUntil(
      broadcastToUser(c.env.UserData, db.userId, {
        type: "workspace.file-share-changed",
        path,
      }),
    );
    noStoreHeaders(c);
    return c.json({ path, share: shareDto(userDataId, share, c.req.url) });
  }),
);

workspaceRouter.get("/file/share", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
    const target = await resolveShareTarget(c, db.userId, c.req.query("path"));
    if (!target.ok) return target.error;
    const { path, userDataId, userData, shareInput } = target;

    const share = await userData.getWorkspaceFileShare(shareInput);
    noStoreHeaders(c);
    return c.json({
      path,
      share: share ? shareDto(userDataId, share, c.req.url) : null,
    });
  }),
);

workspaceRouter.get("/file/shares", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
    const limit = parseShareListLimit(c.req.query("limit"));
    if (limit === null) {
      return c.json(
        { error: "limit must be an integer between 1 and 100" },
        400,
      );
    }
    const rawCursor = c.req.query("cursor");
    const cursor =
      rawCursor === undefined ? undefined : decodeShareListCursor(rawCursor);
    if (rawCursor !== undefined && !cursor) {
      return c.json({ error: "invalid cursor" }, 400);
    }

    const userDataId = c.env.UserData.idFromName(db.userId);
    const userData = c.env.UserData.get(userDataId);
    const workspace = await getAgentByName(c.env.UserWorkspace, db.userId);
    const shares: Array<{
      id: string;
      path: string;
      fileSize: number;
      createdAt: string;
    }> = [];
    const missingShareIds: string[] = [];
    const page = await userData.listWorkspaceFileShares({
      ownerUserId: db.userId,
      limit,
      ...(cursor ? { cursor } : {}),
    });
    const checked = await Promise.all(
      page.shares.map(async (share) => ({
        share,
        stat: await workspace.lstat(share.path),
      })),
    );
    for (const { share, stat } of checked) {
      if (!stat || stat.type !== "file") {
        missingShareIds.push(share.id);
        continue;
      }
      shares.push({
        id: share.id,
        path: share.path,
        fileSize: stat.size ?? 0,
        createdAt: share.createdAt,
      });
    }

    if (missingShareIds.length > 0) {
      try {
        await userData.revokeWorkspaceFileSharesById({
          ownerUserId: db.userId,
          ids: [...new Set(missingShareIds)],
        });
      } catch (error) {
        log.warn("workspace-share", "stale list cleanup failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    noStoreHeaders(c);
    return c.json({
      shares,
      nextCursor: page.nextCursor
        ? encodeShareListCursor(page.nextCursor)
        : null,
    });
  }),
);

workspaceRouter.delete("/file/share", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      id?: unknown;
      path?: unknown;
    };
    const userData = c.env.UserData.get(c.env.UserData.idFromName(db.userId));
    if (typeof body.id === "string") {
      await userData.revokeWorkspaceFileShare({
        ownerUserId: db.userId,
        id: body.id,
      });
      c.executionCtx.waitUntil(
        broadcastToUser(c.env.UserData, db.userId, {
          type: "workspace.file-share-changed",
        }),
      );
      return c.json({ ok: true });
    }
    if (typeof body.path !== "string" || !assertAbsolute(body.path)) {
      return c.json({ error: "path must be an absolute path" }, 400);
    }
    if (body.path.includes("\0")) {
      return c.json({ error: "invalid path" }, 400);
    }
    const path = normalizeWorkspacePath(body.path);
    await userData.revokeWorkspaceFileShares({
      ownerUserId: db.userId,
      path,
    });
    c.executionCtx.waitUntil(
      broadcastToUser(c.env.UserData, db.userId, {
        type: "workspace.file-share-changed",
        path,
      }),
    );
    return c.json({ ok: true });
  }),
);

workspaceRouter.put("/file/bytes", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
    const path = c.req.query("path");
    if (!assertAbsolute(path)) {
      return c.json({ error: "path must be an absolute path" }, 400);
    }
    const body = c.req.raw.body;
    if (!body) return c.json({ error: "request body is required" }, 400);

    const size = Number(c.req.header("content-length"));
    if (!Number.isFinite(size) || size < 0) {
      return c.json({ error: "Content-Length is required" }, 411);
    }

    const rawConflict = c.req.query("conflict");
    if (
      rawConflict &&
      !(WORKSPACE_UPLOAD_CONFLICTS as readonly string[]).includes(rawConflict)
    ) {
      return c.json(
        { error: `unsupported conflict strategy: ${rawConflict}` },
        400,
      );
    }
    const conflict: WorkspaceUploadConflict =
      (rawConflict as WorkspaceUploadConflict) || "overwrite";

    const shape = getWorkspacePathShapeViolation(path);
    if (shape) {
      return c.json(
        {
          error:
            shape.code === "path_too_long"
              ? "upload path is too long"
              : "upload path is too deep",
        },
        400,
      );
    }
    const mimeType = c.req.header("content-type") || undefined;

    const stub = await getAgentByName(c.env.UserWorkspace, db.userId);

    let target: string | null;
    try {
      target = await resolveUploadConflictPath(stub, path, conflict);
    } catch (err) {
      return uploadErrorResponse(c, err);
    }
    if (!target) return c.json({ ok: true, skipped: true, path });

    try {
      await stub.writeFileStream(target, body, mimeType, size);
    } catch (err) {
      return uploadErrorResponse(c, err);
    }
    return c.json({ ok: true, path: target, size });
  }),
);

workspaceRouter.delete("/file", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
    const path = c.req.query("path");
    if (!assertAbsolute(path)) {
      return c.json({ error: "path must be an absolute path" }, 400);
    }
    const recursive = c.req.query("recursive") === "true";
    const stub = await getAgentByName(c.env.UserWorkspace, db.userId);
    try {
      await removeWorkspacePath(stub, path, { recursive, force: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 400);
    }
    return c.json({ ok: true });
  }),
);

workspaceRouter.post("/mkdir", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      path?: unknown;
      recursive?: unknown;
    };
    const path = typeof body.path === "string" ? body.path : "";
    if (!assertAbsolute(path)) {
      return c.json({ error: "path must be an absolute path" }, 400);
    }
    const recursive = body.recursive !== false;
    const stub = await getAgentByName(c.env.UserWorkspace, db.userId);
    try {
      await stub.mkdir(path, { recursive });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 400);
    }
    return c.json({ ok: true, path });
  }),
);

workspaceRouter.post("/mv", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      src?: unknown;
      dest?: unknown;
    };
    const src = typeof body.src === "string" ? body.src : "";
    const dest = typeof body.dest === "string" ? body.dest : "";
    if (!assertAbsolute(src)) {
      return c.json({ error: "src must be an absolute path" }, 400);
    }
    if (!assertAbsolute(dest)) {
      return c.json({ error: "dest must be an absolute path" }, 400);
    }
    if (src === dest) {
      return c.json({ ok: true, src, dest, noop: true });
    }

    if (dest.startsWith(`${src}/`)) {
      return c.json({ error: "cannot move a directory under itself" }, 400);
    }
    const stub = await getAgentByName(c.env.UserWorkspace, db.userId);
    try {
      await stub.mv(src, dest);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 400);
    }
    return c.json({ ok: true, src, dest });
  }),
);

function uploadErrorResponse(c: Context<{ Bindings: Env }>, err: unknown) {
  const billingError = asBillingLimitError(err);
  if (billingError) {
    const response = billingLimitErrorToHttpResponse(billingError);
    return c.json(response.body, response.status);
  }
  if (err instanceof WorkspaceUploadError) {
    return c.json({ error: err.message }, 400);
  }
  throw err;
}

class WorkspaceUploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkspaceUploadError";
  }
}

function buildConflictRenamePath(path: string, attempt: number): string {
  const slash = path.lastIndexOf("/");
  const dir = slash <= 0 ? "" : path.slice(0, slash);
  const basename = slash <= 0 ? path.slice(1) : path.slice(slash + 1);
  const dot = basename.lastIndexOf(".");
  const hasExtension = dot > 0;
  const stem = hasExtension ? basename.slice(0, dot) : basename;
  const ext = hasExtension ? basename.slice(dot) : "";
  const renamed = `${stem} (${attempt})${ext}`;
  return dir ? `${dir}/${renamed}` : `/${renamed}`;
}

async function resolveUploadConflictPath(
  workspace: { stat(path: string): Promise<unknown | null> },
  path: string,
  conflict: WorkspaceUploadConflict,
): Promise<string | null> {
  if (conflict === "overwrite") return path;
  if (!(await workspacePathExists(workspace, path))) return path;
  if (conflict === "skip") return null;

  for (let attempt = 1; attempt <= 1000; attempt += 1) {
    const candidate = buildConflictRenamePath(path, attempt);
    if (!(await workspacePathExists(workspace, candidate))) {
      return candidate;
    }
  }
  throw new WorkspaceUploadError(
    `Could not find an available filename for ${path}.`,
  );
}

async function workspacePathExists(
  workspace: { stat(path: string): Promise<unknown | null> },
  path: string,
): Promise<boolean> {
  try {
    return (await workspace.stat(path)) != null;
  } catch {
    return false;
  }
}

const GLOB_LIMIT = 500;
const GLOB_META = /[*?[\]]/;

workspaceRouter.get("/glob", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
    const pattern = c.req.query("pattern");
    if (!pattern) {
      return c.json({ error: "pattern query required" }, 400);
    }
    const stub = await getAgentByName(c.env.UserWorkspace, db.userId);

    let candidates: string[];
    if (GLOB_META.test(pattern)) {
      candidates = (await stub.glob(pattern)).map((m) => m.path);
    } else {
      const needle = pattern.toLowerCase();
      candidates = (await stub.glob("**/*"))
        .map((m) => m.path)
        .filter((p) => p.toLowerCase().includes(needle));
    }

    const truncated = candidates.length > GLOB_LIMIT;
    const matches = (
      truncated ? candidates.slice(0, GLOB_LIMIT) : candidates
    ).map((path) => ({ path }));
    return c.json({ pattern, matches, truncated });
  }),
);
