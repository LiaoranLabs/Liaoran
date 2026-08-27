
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
import { normalizeWorkspacePath } from "../lib/workspace-upload-path";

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



    const content =
      stat.size > FILE_PREVIEW_MAX_BYTES ? null : await stub.readFile(path);
    return c.json({ path, content, stat });
  }),
);




workspaceRouter.get("/file/bytes", (c) =>
  withAuthedUserDb(c, async (user) => {
    const path = c.req.query("path");
    if (!assertAbsolute(path)) {
      return c.json({ error: "path must be an absolute path" }, 400);
    }
    const stub = await getAgentByName(c.env.UserWorkspace, user.id);





    const handle = await stub.fileHandle(path).catch(() => null);
    if (!handle) return c.json({ error: "Not found" }, 404);

    const etag = `"v1-${handle.updatedAt}"`;


    if (c.req.header("If-None-Match") === etag) {
      return new Response(null, { status: 304 });
    }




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

workspaceRouter.post("/file/share", (c) =>
  withAuthedUserDb(c, async (user) => {
    const body = (await c.req.json().catch(() => ({}))) as { path?: unknown };
    if (typeof body.path !== "string" || !assertAbsolute(body.path)) {
      return c.json({ error: "path must be an absolute path" }, 400);
    }
    if (body.path.includes("\0")) {
      return c.json({ error: "invalid path" }, 400);
    }
    const path = normalizeWorkspacePath(body.path);
    if (path === "/") return c.json({ error: "file required" }, 400);

    const workspace = await getAgentByName(c.env.UserWorkspace, user.id);
    const handle = await workspace.shareableFileHandle(path).catch(() => null);
    if (!handle) return c.json({ error: "Not found" }, 404);

    const userDataId = c.env.UserData.idFromName(user.id);
    const userData = c.env.UserData.get(userDataId);
    const share = await userData.createWorkspaceFileShare({
      ownerUserId: user.id,
      path,
      fileSize: handle.size,
      fileUpdatedAt: handle.updatedAt,
      fileRevision: handle.revision,
    });
    const currentHandle = await workspace
      .shareableFileHandle(path)
      .catch(() => null);
    if (
      !currentHandle ||
      currentHandle.size !== handle.size ||
      currentHandle.updatedAt !== handle.updatedAt ||
      currentHandle.revision !== handle.revision
    ) {
      await userData.revokeWorkspaceFileShare({
        ownerUserId: user.id,
        id: share.id,
      });
      return c.json({ error: "File changed while sharing" }, 409);
    }
    const url = new URL(
      `/s/${userDataId.toString()}/${share.id}/${share.secret}`,
      c.req.url,
    ).toString();
    c.header("Cache-Control", "private, no-store");
    c.header("Cloudflare-CDN-Cache-Control", "no-store");
    return c.json({
      id: share.id,
      path,
      url,
      createdAt: share.createdAt,
    });
  }),
);

workspaceRouter.delete("/file/share", (c) =>
  withAuthedUserDb(c, async (user) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      id?: unknown;
      path?: unknown;
    };
    const userData = c.env.UserData.get(c.env.UserData.idFromName(user.id));
    if (typeof body.id === "string") {
      await userData.revokeWorkspaceFileShare({
        ownerUserId: user.id,
        id: body.id,
      });
      return c.json({ ok: true });
    }
    if (typeof body.path !== "string" || !assertAbsolute(body.path)) {
      return c.json({ error: "path must be an absolute path" }, 400);
    }
    const path = normalizeWorkspacePath(body.path);
    await userData.revokeWorkspaceFileShares({ path });
    return c.json({ ok: true });
  }),
);








workspaceRouter.put("/file/bytes", (c) =>
  withAuthedUserDb(c, async (user) => {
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

    const stub = await getAgentByName(c.env.UserWorkspace, user.id);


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
