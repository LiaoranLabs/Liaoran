/**
 * /api/workspace — the user's shell-native file explorer.
 * Per-user-D1 makes "the auth'd user IS the workspace owner" implicit;
 * the only gate is getAuthedUser via withAuthedUserDb.
 */
import { Hono, type Context } from "hono";
import { getAgentByName } from "agents";
import {
  effectiveWorkspaceUploadLimits,
  WORKSPACE_UPLOAD_REQUEST_OVERHEAD_BYTES,
} from "@liaoran/shared/files/workspace-upload";
import { inlineDispositionFor } from "../lib/content-disposition";
import {
  asBillingLimitError,
  BillingLimitError,
  billingLimitErrorToHttpResponse,
  entitlementBillingError,
  errorDetails,
} from "../lib/billing/errors";
import {
  resolvePlanQuota,
  resolveUserEntitlement,
} from "../lib/billing/entitlements";
import { removeWorkspacePath } from "../lib/workspace-delete";
import { parentDirForUploadPath } from "../lib/workspace-upload-path";
import {
  WorkspaceUploadError,
  WorkspaceUploadTooLargeError,
  assertWorkspaceUploadContentLength,
  buildConflictRenamePath,
  prepareWorkspaceUploadPlan,
  type UploadConflictStrategy,
} from "../lib/workspace-upload-request";
import { withAuthedUserDb } from "../lib/with-auth";

export const workspaceRouter = new Hono<{ Bindings: Env }>();

// Mirrors projects.ts EXT_MIME — keep them in sync. The Workspace
// stores whatever mime type the writer passed (often empty for agent
// writes); without this fallback the browser refuses to render
// images / pdf inline and forces a download.
const EXT_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  svg: "image/svg+xml",
  heic: "image/heic",
  heif: "image/heif",
  pdf: "application/pdf",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  json: "application/json; charset=utf-8",
};

function inferMimeType(stored: string | undefined | null, path: string): string {
  if (stored && stored !== "application/octet-stream") return stored;
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return EXT_MIME[ext] ?? stored ?? "application/octet-stream";
}

function assertAbsolute(path: string | undefined | null): path is string {
  return typeof path === "string" && path.startsWith("/");
}

async function resolveWorkspaceUploadQuota(
  env: Pick<Env, "liaoran_control" | "BILLING_PLAN_QUOTAS_JSON">,
  userId: string,
): Promise<{ maxFileBytes: number; maxTotalBytes: number }> {
  let entitlement: Awaited<ReturnType<typeof resolveUserEntitlement>>;
  try {
    entitlement = await resolveUserEntitlement(env.liaoran_control, userId);
  } catch (error) {
    throw entitlementBillingError(userId, error);
  }

  try {
    // Clamp the plan's advertised (TB-scale) quota to what the current
    // buffered-in-memory upload path can actually deliver. Shared with the
    // client pre-flight so both enforce and report the same caps.
    return effectiveWorkspaceUploadLimits(resolvePlanQuota(env, entitlement));
  } catch (error) {
    throw new BillingLimitError(
      "billing_config_invalid",
      "Billing quota configuration is invalid",
      {
        userId,
        plan: entitlement.plan,
        ...errorDetails(error),
      },
    );
  }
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
    const [stat, content] = await Promise.all([
      stub.stat(path),
      stub.readFile(path),
    ]);
    if (!stat) return c.json({ error: "Not found" }, 404);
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
    let stat: Awaited<ReturnType<typeof stub.stat>>;
    let bytes: Uint8Array | null;
    try {
      [stat, bytes] = await Promise.all([
        stub.stat(path),
        stub.readFileBytes(path),
      ]);
    } catch {
      return c.json({ error: "Not found" }, 404);
    }
    if (!stat || !bytes) return c.json({ error: "Not found" }, 404);

    const mimeType = inferMimeType(stat.mimeType, path);
    const etag = `"v1-${stat.updatedAt}"`;
    if (c.req.header("If-None-Match") === etag) {
      return new Response(null, { status: 304 });
    }
    const filename = path.split("/").pop() || "file";
    const disposition = inlineDispositionFor(filename);
    return new Response(new Blob([bytes], { type: mimeType }), {
      headers: {
        "Cache-Control": "private, max-age=60",
        "Content-Disposition": disposition,
        ETag: etag,
      },
    });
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
  if (err instanceof WorkspaceUploadTooLargeError) {
    return c.json({ error: err.message }, 413);
  }
  if (err instanceof WorkspaceUploadError) {
    return c.json({ error: err.message }, 400);
  }
  throw err;
}

// Multipart upload — manifest binds each relative path to a file:<id> field.
workspaceRouter.post("/upload", (c) => {
  return withAuthedUserDb(c, async (user) => {
    let quota: Awaited<ReturnType<typeof resolveWorkspaceUploadQuota>>;
    try {
      quota = await resolveWorkspaceUploadQuota(c.env, user.id);
      // Reject an oversized request before buffering its body — the cap
      // tracks the resolved plan so paid tiers aren't held to the free
      // request ceiling.
      assertWorkspaceUploadContentLength(
        c.req.header("content-length"),
        quota.maxTotalBytes + WORKSPACE_UPLOAD_REQUEST_OVERHEAD_BYTES,
      );
    } catch (err) {
      return uploadErrorResponse(c, err);
    }

    let body: Awaited<ReturnType<typeof c.req.parseBody>>;
    try {
      body = await c.req.parseBody({ all: true });
    } catch (err) {
      return uploadErrorResponse(c, err);
    }

    const rawDir = body.dir;
    const dir =
      typeof rawDir === "string" && rawDir.length > 0 ? rawDir : "/";
    if (!assertAbsolute(dir)) {
      return c.json({ error: "dir must be an absolute path" }, 400);
    }
    let plan: ReturnType<typeof prepareWorkspaceUploadPlan>;
    try {
      plan = prepareWorkspaceUploadPlan({
        dir,
        body: body as Record<string, unknown>,
        maxFileBytes: quota.maxFileBytes,
        maxTotalBytes: quota.maxTotalBytes,
      });
    } catch (err) {
      return uploadErrorResponse(c, err);
    }

    const stub = await getAgentByName(c.env.UserWorkspace, user.id);
    const written: Array<{ path: string; size: number }> = [];
    const skipped: Array<{ path: string; reason: "exists" }> = [];

    for (const item of plan.files) {
      let path: string | null;
      try {
        path = await resolveUploadConflictPath(
          stub,
          item.path,
          plan.conflict,
        );
      } catch (err) {
        return uploadErrorResponse(c, err);
      }
      if (!path) {
        skipped.push({ path: item.path, reason: "exists" });
        continue;
      }
      const file = item.file;
      const parentDir = parentDirForUploadPath(path);
      try {
        if (parentDir !== "/") {
          await stub.mkdir(parentDir, { recursive: true });
        }
        // Stream to the workspace (spills to R2) instead of buffering the
        // whole file and passing it as one RPC arg — that hit the 32 MiB
        // RPC-argument limit for large files.
        await stub.writeFileStream(
          path,
          file.stream(),
          file.type || undefined,
          file.size,
        );
      } catch (err) {
        return uploadErrorResponse(c, err);
      }
      written.push({ path, size: file.size });
    }
    return c.json({ ok: true, written, skipped, conflict: plan.conflict });
  });
});

async function resolveUploadConflictPath(
  workspace: { stat(path: string): Promise<unknown | null> },
  path: string,
  conflict: UploadConflictStrategy,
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
