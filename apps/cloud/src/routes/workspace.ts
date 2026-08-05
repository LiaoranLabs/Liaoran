/**
 * /api/workspace — the user's shell-native file explorer.
 * Per-user-D1 makes "the auth'd user IS the workspace owner" implicit;
 * the only gate is getAuthedUser via withAuthedUserDb.
 */
import { Hono, type Context } from "hono";
import { getAgentByName } from "agents";
import {
  EMBEDDABLE_ISOLATION_HEADERS,
  inlineDispositionFor,
} from "../lib/content-disposition";
import {
  asBillingLimitError,
  billingLimitErrorToHttpResponse,
} from "../lib/billing/errors";
import {
  WORKSPACE_UPLOAD_CONFLICTS,
  getWorkspacePathShapeViolation,
  type WorkspaceUploadConflict,
} from "@liaoran/shared/files/workspace-upload";
import { FILE_PREVIEW_MAX_BYTES } from "@liaoran/shared/files/file-preview";
import { resolveFilePreviewMimeType } from "@liaoran/shared/files/preview-mime";
import { removeWorkspacePath } from "../lib/workspace-delete";
import {
  parseByteRange,
  workspaceStreamForHandle,
} from "../lib/workspace-file-stream";
import { withAuthedUserDb } from "../lib/with-auth";

export const workspaceRouter = new Hono<{ Bindings: Env }>();

function assertAbsolute(path: string | undefined | null): path is string {
  return typeof path === "string" && path.startsWith("/");
}

workspaceRouter.get("/files", (c) =>
  withAuthedUserDb(c, async (user) => {
    const dir = c.req.query("dir") ?? "/";
    if (!assertAbsolute(dir)) {
      return c.json({ error: "dir must be an absolute path" }, 400);
    }
    const stub = await getAgentByName(c.env.UserWorkspace, user.id);
    const entries = await stub.readDir(dir);
    return c.json({ dir, entries });
  }),
);

workspaceRouter.get("/file", (c) =>
  withAuthedUserDb(c, async (user) => {
    const path = c.req.query("path");
    if (!assertAbsolute(path)) {
      return c.json({ error: "path must be an absolute path" }, 400);
    }
    const stub = await getAgentByName(c.env.UserWorkspace, user.id);
    const stat = await stub.stat(path);
    if (!stat) return c.json({ error: "Not found" }, 404);
    // Viewers cap text previews at FILE_PREVIEW_MAX_BYTES, so don't
    // read (and JSON-ship through the single-threaded DO) content they
    // would discard — oversize bytes stay behind /file/bytes.
    const content =
      stat.size > FILE_PREVIEW_MAX_BYTES ? null : await stub.readFile(path);
    return c.json({ path, content, stat });
  }),
);

// Streams raw bytes for inline image/pdf/video preview, with ETag
// matching /api/projects/:id/file/bytes so the browser does the
// same conditional GETs.
workspaceRouter.get("/file/bytes", (c) =>
  withAuthedUserDb(c, async (user) => {
    const path = c.req.query("path");
    if (!assertAbsolute(path)) {
      return c.json({ error: "path must be an absolute path" }, 400);
    }
    const stub = await getAgentByName(c.env.UserWorkspace, user.id);
    // Metadata-only DO call. The bytes deliberately do NOT transit the
    // single-threaded UserWorkspace DO: an R2-backed file is read
    // straight from the bucket binding below, so a large download
    // can't pin the DO (and every other file op for this user) for
    // the whole transfer.
    const handle = await stub.fileHandle(path).catch(() => null);
    if (!handle) return c.json({ error: "Not found" }, 404);

    const etag = `"v1-${handle.updatedAt}"`;
    // Short-circuit before touching the bytes — a matching conditional
    // GET never needs to open the file stream.
    if (c.req.header("If-None-Match") === etag) {
      return new Response(null, { status: 304 });
    }

    // Range support is what makes <video> seeking work. If-Range with a
    // stale validator means the client's partial copy is outdated —
    // answer with the full current file instead of mixing versions.
    const ifRange = c.req.header("If-Range");
    const range = parseByteRange(
      ifRange && ifRange !== etag ? null : c.req.header("Range"),
      handle.size,
    );
    if (range === "unsatisfiable") {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${handle.size}` },
      });
    }

    const stream = await workspaceStreamForHandle(
      c.env.liaoran_artifacts,
      stub,
      path,
      handle,
      range ?? undefined,
    );
    if (!stream) return c.json({ error: "Not found" }, 404);

    const mimeType = resolveFilePreviewMimeType(path, handle.mimeType);
    const filename = path.split("/").pop() || "file";
    const disposition = inlineDispositionFor(filename);
    return new Response(stream, {
      status: range ? 206 : 200,
      headers: {
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=60",
        "Content-Disposition": disposition,
        "Content-Type": mimeType,
        "Content-Length": String(range ? range.length : handle.size),
        ETag: etag,
        // Embeddable in the cross-origin-isolated /workspace page's iframe.
        ...EMBEDDABLE_ISOLATION_HEADERS,
        ...(range
          ? {
              "Content-Range": `bytes ${range.offset}-${
                range.offset + range.length - 1
              }/${handle.size}`,
            }
          : {}),
      },
    });
  }),
);

// Streaming single-file upload: the raw request body is piped straight
// into the workspace, never buffered in the Worker. This bypasses the
// 128MB Worker-memory ceiling that the multipart /upload path hits (it
// parseBody()s the whole request) and the 32MiB RPC arg limit
// (writeFileStream streams its ReadableStream over RPC). The only cap
// left is Cloudflare's per-request body limit, enforced at the edge by
// account plan (Free/Pro 100MB · Business 200MB · Enterprise 500MB).
workspaceRouter.put("/file/bytes", (c) =>
  withAuthedUserDb(c, async (user) => {
    const path = c.req.query("path");
    if (!assertAbsolute(path)) {
      return c.json({ error: "path must be an absolute path" }, 400);
    }
    const body = c.req.raw.body;
    if (!body) return c.json({ error: "request body is required" }, 400);
    // Streaming write needs a known length (FixedLengthStream). Require
    // Content-Length so there's a single path — known-length → streamed →
    // quota-checked; a chunked/omitted body would otherwise buffer in the
    // DO and bypass the quota check.
    const size = Number(c.req.header("content-length"));
    if (!Number.isFinite(size) || size < 0) {
      return c.json({ error: "Content-Length is required" }, 411);
    }
    // Missing/empty defaults to overwrite; a non-empty typo (e.g. "skpi")
    // must NOT silently fall through to overwrite — reject it, matching the
    // old multipart parser's 400 for unsupported strategies.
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
    // Path-shape limits used to be enforced by the multipart parser;
    // this PUT is now the choke point, so run them server-side too —
    // the shared pre-flight only covers well-behaved clients. Same rule
    // as the client, applied to the absolute workspace path.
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

    const stub = await getAgentByName(c.env.UserWorkspace, user.id);
    // Same conflict handling as the multipart /upload path: skip returns
    // null when the file exists; rename picks a free "name-N" path.
    let target: string | null;
    try {
      target = await resolveUploadConflictPath(stub, path, conflict);
    } catch (err) {
      return uploadErrorResponse(c, err);
    }
    if (!target) return c.json({ ok: true, skipped: true, path });

    try {
      // assertWriteAllowed runs inside writeFileStream before the stream
      // is consumed, so an over-quota upload is rejected without spooling;
      // writeFileStream creates the parent dir itself.
      await stub.writeFileStream(target, body, mimeType, size);
    } catch (err) {
      return uploadErrorResponse(c, err);
    }
    return c.json({ ok: true, path: target, size });
  }),
);

// `recursive=true` is required for directories (POSIX `rm` vs `rm -r`);
// `force=true` swallows ENOENT so a best-effort delete doesn't 500 on
// a row that vanished mid-request.
workspaceRouter.delete("/file", (c) =>
  withAuthedUserDb(c, async (user) => {
    const path = c.req.query("path");
    if (!assertAbsolute(path)) {
      return c.json({ error: "path must be an absolute path" }, 400);
    }
    const recursive = c.req.query("recursive") === "true";
    const stub = await getAgentByName(c.env.UserWorkspace, user.id);
    try {
      await removeWorkspacePath(stub, path, { recursive, force: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 400);
    }
    return c.json({ ok: true });
  }),
);

// Recursive by default (mkdir -p). Re-creating an existing dir is
// a no-op on the underlying Workspace.
workspaceRouter.post("/mkdir", (c) =>
  withAuthedUserDb(c, async (user) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      path?: unknown;
      recursive?: unknown;
    };
    const path = typeof body.path === "string" ? body.path : "";
    if (!assertAbsolute(path)) {
      return c.json({ error: "path must be an absolute path" }, 400);
    }
    const recursive = body.recursive !== false;
    const stub = await getAgentByName(c.env.UserWorkspace, user.id);
    try {
      await stub.mkdir(path, { recursive });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 400);
    }
    return c.json({ ok: true, path });
  }),
);

// A rename is a `mv` whose `dest` shares the `src` parent; same
// route. Recursive on by default so dragging a folder works without
// the caller passing a flag.
workspaceRouter.post("/mv", (c) =>
  withAuthedUserDb(c, async (user) => {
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
    // Reject upfront — the underlying shell's error for this case is
    // confusing and the partial state is a pain to recover.
    if (dest.startsWith(`${src}/`)) {
      return c.json(
        { error: "cannot move a directory under itself" },
        400,
      );
    }
    const stub = await getAgentByName(c.env.UserWorkspace, user.id);
    try {
      await stub.mv(src, dest, { recursive: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 400);
    }
    return c.json({ ok: true, src, dest });
  }),
);

// Maps upload validation errors to HTTP responses and rethrows anything
// else. Keeps status mapping in one place across the route's guarded steps.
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

/** Given a path that already exists, produce a non-colliding
 *  "name (N).ext" variant for the `rename` conflict strategy. */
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

// Two search modes:
//   • Glob (contains `* ? [ ]`) → passed straight to Workspace.glob.
//   • Plain text → case-insensitive substring scan across all paths.
//     Globs `**/*` then JS-filters because Workspace.glob has no
//     "contains" mode; swap for a sqlite LIKE if N ever bites.
const GLOB_LIMIT = 500;
const GLOB_META = /[*?[\]]/;

workspaceRouter.get("/glob", (c) =>
  withAuthedUserDb(c, async (user) => {
    const pattern = c.req.query("pattern");
    if (!pattern) {
      return c.json({ error: "pattern query required" }, 400);
    }
    const stub = await getAgentByName(c.env.UserWorkspace, user.id);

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
    const matches = (truncated
      ? candidates.slice(0, GLOB_LIMIT)
      : candidates
    ).map((path) => ({ path }));
    return c.json({ pattern, matches, truncated });
  }),
);
