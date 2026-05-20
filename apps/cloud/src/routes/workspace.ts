/**
 * /api/workspace — unified per-user file explorer.
 *
 * The user's whole UserWorkspace DO is one filesystem. Each project
 * has its own directory (project_workspaces.path; typically
 * /projects/<name>/ but the user can move it), and anything else
 * the agent or user writes goes wherever they picked — the shell
 * is the storage.
 * These routes expose that filesystem directly so the user can see,
 * search, download, delete, and upload anywhere.
 *
 * Both the user and the agent see the same paths. There is no UUID
 * layer and no resolver — `/projects/my-app/foo.md` is the path the
 * shell stores and the path that surfaces in the UI.
 *
 * Auth is "the user IS the workspace owner" (per-user-D1 makes that
 * implicit), so the only gate is getAuthedUser via withAuthedUserDb.
 */
import { Hono } from "hono";
import { getAgentByName } from "agents";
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

// List a directory. `dir` defaults to "/" so the front-end can mount
// the tree at the workspace root with one round-trip.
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

// Read text content. Mirror /api/projects/:id/file: 404 when the
// underlying stat misses, return the decoded UTF-8 content otherwise.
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

// Stream raw bytes — used for inline image / pdf / video preview.
// Cache + ETag identical in shape to the project-scoped route so the
// browser does the same conditional GETs.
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
    const asciiName = filename.replace(/[^\x20-\x7e]/g, "_");
    const disposition =
      `inline; filename="${asciiName.replace(/["\\]/g, "_")}"; ` +
      `filename*=UTF-8''${encodeURIComponent(filename)}`;
    return new Response(new Blob([bytes], { type: mimeType }), {
      headers: {
        "Cache-Control": "private, max-age=60",
        "Content-Disposition": disposition,
        ETag: etag,
      },
    });
  }),
);

// Delete. `recursive=true` is required for directories, mirroring
// POSIX `rm` vs `rm -r`. `force=true` silently swallows ENOENT so a
// best-effort delete doesn't 500 on a row that vanished mid-request.
workspaceRouter.delete("/file", (c) =>
  withAuthedUserDb(c, async (user) => {
    const path = c.req.query("path");
    if (!assertAbsolute(path)) {
      return c.json({ error: "path must be an absolute path" }, 400);
    }
    const recursive = c.req.query("recursive") === "true";
    const stub = await getAgentByName(c.env.UserWorkspace, user.id);
    try {
      await stub.rm(path, { recursive, force: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 400);
    }
    return c.json({ ok: true });
  }),
);

// Multipart upload. Body field `files` (one or many) + optional text
// field `dir` (absolute path; defaults to "/"). Filenames are
// sanitized — anything outside a-z 0-9 . _ - becomes underscore, and
// a leading dot is stripped so users can't accidentally drop dotfiles
// like `.htaccess` into a directory served by something else.
workspaceRouter.post("/upload", (c) =>
  withAuthedUserDb(c, async (user) => {
    const body = await c.req.parseBody({ all: true });
    const rawDir = body.dir;
    const dir =
      typeof rawDir === "string" && rawDir.length > 0 ? rawDir : "/";
    if (!assertAbsolute(dir)) {
      return c.json({ error: "dir must be an absolute path" }, 400);
    }
    const raw = body.files;
    const candidates = Array.isArray(raw) ? raw : raw ? [raw] : [];
    const files = candidates.filter((v): v is File => v instanceof File);
    if (files.length === 0) {
      return c.json(
        { error: "No files in upload (expected field `files`)." },
        400,
      );
    }

    const stub = await getAgentByName(c.env.UserWorkspace, user.id);
    const written: Array<{ path: string; size: number }> = [];

    // Trailing slash normalization — joining with `/` would yield
    // `//foo` when dir is "/" and `/a//foo` when dir is "/a/".
    const dirNorm = dir.endsWith("/") ? dir.slice(0, -1) : dir;

    function sanitize(name: string): string {
      const base = name.replace(/^.*[\\/]/, "");
      const stripped = base.replace(/^\.+/, "");
      const safe = stripped.replace(/[^a-zA-Z0-9._-]/g, "_");
      return safe.length > 0 ? safe : "upload";
    }

    for (const file of files) {
      const safeName = sanitize(file.name);
      const path = `${dirNorm}/${safeName}`;
      const bytes = new Uint8Array(await file.arrayBuffer());
      await stub.writeFileBytes(path, bytes, file.type || undefined);
      written.push({ path, size: file.size });
    }
    return c.json({ ok: true, written });
  }),
);

// Glob search across the whole workspace. Pattern is whatever the
// underlying @cloudflare/shell Workspace accepts (basic globstar).
// Capped server-side at 500 results to keep payloads bounded; the UI
// surfaces a "narrow your search" hint when we hit it.
const GLOB_LIMIT = 500;
workspaceRouter.get("/glob", (c) =>
  withAuthedUserDb(c, async (user) => {
    const pattern = c.req.query("pattern");
    if (!pattern) {
      return c.json({ error: "pattern query required" }, 400);
    }
    const stub = await getAgentByName(c.env.UserWorkspace, user.id);
    // @cloudflare/shell's Workspace.glob returns FileInfo[] (objects
    // with `.path`), not bare path strings.
    const rawMatches = await stub.glob(pattern);
    const allPaths = rawMatches.map((m) => m.path);
    const truncated = allPaths.length > GLOB_LIMIT;
    const matches = (truncated ? allPaths.slice(0, GLOB_LIMIT) : allPaths).map(
      (path) => ({ path }),
    );
    return c.json({ pattern, matches, truncated });
  }),
);
