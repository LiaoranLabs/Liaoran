import type { Context } from "hono";
import { zValidator } from "@hono/zod-validator";
import { CreateProjectInput, UpdateProjectInput } from "@liaoran/shared";
import { getAgentByName } from "agents";
import { Hono } from "hono";
import {
  BillingLimitError,
  billingLimitErrorToHttpResponse,
} from "../lib/billing/errors";
import {
  assertCanCreateProject,
  assertCanUseBillingFeature,
} from "../lib/billing/plan-features";
import { broadcastToUser } from "../lib/broadcast";
import { purgeProjectArtifacts } from "../lib/purge-artifacts";
import { withAuthedUserDb } from "../lib/with-auth";
import * as projectService from "../services/project";
import * as projectWorkspaceService from "../services/project-workspace";
import {
  resolveProjectPath,
  withTrailingSlash,
} from "../agent/workspace-paths";
import type { UserDb } from "../lib/user-db";

/**
 * Look up a project's shell-native directory from project_workspaces.
 * Returns the path with trailing slash. Routes that browse / read /
 * write project files all go through here so there's exactly one
 * place that knows "where do this project's files live?".
 */
async function projectDirOr404(
  db: UserDb,
  c: Context<{ Bindings: Env }>,
  projectId: string,
): Promise<{ prefix: string } | Response> {
  const ws = await projectWorkspaceService.getDefaultWorkspace(db, projectId);
  if (!ws) {
    return c.json(
      { error: "Project has no default workspace path set." },
      404,
    );
  }
  return { prefix: withTrailingSlash(ws.path) };
}

export const projectsRouter = new Hono<{ Bindings: Env }>();

// Fire-and-forget broadcast via waitUntil so the API response doesn't
// pay the DO RPC latency. Caller passes `c` so we have access to
// executionCtx without re-typing the binding shape.
const broadcastProjectChange = (
  c: Context<{ Bindings: Env }>,
  userId: string,
  projectId: string,
) => {
  c.executionCtx.waitUntil(
    broadcastToUser(c.env.UserOpLog, userId, {
      type: "project.updated",
      projectId,
    }),
  );
};

projectsRouter.get("/", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const includeArchived = c.req.query("includeArchived") === "true";
    const status = c.req.query("status");
    let rows = await projectService.listUserProjects(db, { includeArchived });
    if (status) {
      rows = rows.filter(
        (r: (typeof rows)[number]) => r.status === status,
      );
    }
    return c.json(rows);
  }),
);

projectsRouter.post("/", zValidator("json", CreateProjectInput), (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const input = c.req.valid("json");
    try {
      await assertCanCreateProject({
        env: c.env,
        controlDb: c.env.liaoran_control,
        userId: user.id,
        db,
      });
      if ((input.personas ?? []).length > 0) {
        await assertCanUseBillingFeature({
          env: c.env,
          controlDb: c.env.liaoran_control,
          userId: user.id,
          feature: "customAgents",
        });
      }
      const { project, pmAgentId } = await projectService.createProject(db, {
        name: input.name,
        description: input.description,
        status: input.status,
        supportNotes: input.supportNotes,
        isSequential: input.isSequential,
        isFocused: input.isFocused,
        provider: input.provider,
        model: input.model,
        personas: input.personas,
      });
      broadcastProjectChange(c, user.id, project.id);
      return c.json(
        { ...project, pmAgentId, role: "admin" as const },
        201,
      );
    } catch (e) {
      if (e instanceof BillingLimitError) {
        const response = billingLimitErrorToHttpResponse(e);
        return c.json(response.body, response.status);
      }
      if (e instanceof projectService.UserInputError) {
        return c.json({ error: e.message }, 400);
      }
      throw e;
    }
  }),
);

projectsRouter.get("/:projectId", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const project = await projectService.getProject(db, c.req.param("projectId"));
    if (!project) return c.json({ error: "Not found" }, 404);
    return c.json(project);
  }),
);

projectsRouter.patch(
  "/:projectId",
  zValidator("json", UpdateProjectInput),
  (c) =>
    withAuthedUserDb(c, async (user, db) => {
      const projectId = c.req.param("projectId");
      const input = c.req.valid("json");
      const updated = await projectService.updateProjectFields(db, projectId, {
        name: input.name,
        description: input.description,
        backgroundUrl: input.backgroundUrl,
        pmAgentId: input.pmAgentId,
        status: input.status,
        supportNotes: input.supportNotes,
        isSequential: input.isSequential,
        isFocused: input.isFocused,
        orderNum: input.orderNum,
      });
      if (!updated) return c.json({ error: "Not found" }, 404);
      // Renaming a project's display name leaves the workspace
      // directory where it is — name and directory are decoupled by
      // design. Moving the directory is a separate operation against
      // project_workspaces.
      broadcastProjectChange(c, user.id, projectId);
      return c.json({ ...updated, role: "admin" as const });
    }),
);

projectsRouter.delete("/:projectId", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const projectId = c.req.param("projectId");
    // Purge Cloudflare-side artifacts before D1 cascade — once the
    // agent_tasks + project_workspaces rows are gone we can't find
    // the DOs and R2 prefixes to clean up.
    await purgeProjectArtifacts(c.env, db, projectId);
    await projectService.deleteProject(db, projectId);
    broadcastProjectChange(c, user.id, projectId);
    return c.json({ ok: true });
  }),
);

// ── Project Agents ────────────────────────────────────────
// Single-user model: every agent in the user's per-user DB is reachable
// from every project. The /agents subset endpoints stay for apps/web
// compatibility but no admin gate is needed.

projectsRouter.get("/:projectId/agents", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const projectId = c.req.param("projectId");
    const project = await projectService.getProject(db, projectId);
    if (!project) return c.json({ error: "Not found" }, 404);
    return c.json(await projectService.listProjectAgents(db, projectId));
  }),
);

// Attach an existing agent to a project. Idempotent — re-attaching is a
// no-op. Service validates the agent exists and surfaces a structured
// error result so we can mirror server's 400 on unknown agent.
projectsRouter.put("/:projectId/agents/:agentId", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const projectId = c.req.param("projectId");
    const agentId = c.req.param("agentId");
    const result = await projectService.addAgentToProject(
      db,
      projectId,
      agentId,
    );
    if (!result.ok) return c.json({ error: result.error }, 400);
    return c.json(result.assignment, 201);
  }),
);

projectsRouter.delete("/:projectId/agents/:agentId", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const projectId = c.req.param("projectId");
    const agentId = c.req.param("agentId");

    if (await projectService.isAgentProjectPm(db, projectId, agentId)) {
      return c.json(
        { error: "Reassign the project manager before removing that agent" },
        400,
      );
    }

    await projectService.removeAgentFromProject(db, projectId, agentId);
    return c.json({ ok: true });
  }),
);

// ── Project workspace files ─────────────────────────────────
//
// Read-only browsing of the user's project workspace, scoped to
// /projects/<projectId>/. Agents already write into the workspace via
// Think's auto-registered file tools (read/write/edit/list) — these
// endpoints expose the same view to the user. RPC into the user DO;
// auth is "user owns the project D1 row" (per-user-D1 makes that
// implicit).
//
// Write/delete from the UI are intentionally not exposed yet — let
// the user observe what agents do before opening a manual edit path.

// List directory contents.
projectsRouter.get("/:projectId/files", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const projectId = c.req.param("projectId");
    const project = await projectService.getProject(db, projectId);
    if (!project) return c.json({ error: "Not found" }, 404);

    const dirRes = await projectDirOr404(db, c, projectId);
    if (dirRes instanceof Response) return dirRes;
    const { prefix } = dirRes;

    const dir = c.req.query("dir") ?? "/";
    const stub = await getAgentByName(c.env.UserWorkspace, user.id);
    const rawEntries = await stub.readDir(
      resolveProjectPath(prefix, dir),
    );
    const entries = rawEntries.map((e) => ({
      ...e,
      path:
        typeof e.path === "string" && e.path.startsWith(prefix)
          ? e.path.slice(prefix.length - 1) // keep leading slash
          : e.path,
    }));
    return c.json({ dir, entries });
  }),
);

// Read a single file's contents. Path comes via query string so
// directory separators don't tangle with route params.
projectsRouter.get("/:projectId/file", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const projectId = c.req.param("projectId");
    const project = await projectService.getProject(db, projectId);
    if (!project) return c.json({ error: "Not found" }, 404);

    const path = c.req.query("path");
    if (!path) return c.json({ error: "path query required" }, 400);

    const dirRes = await projectDirOr404(db, c, projectId);
    if (dirRes instanceof Response) return dirRes;

    const stub = await getAgentByName(c.env.UserWorkspace, user.id);
    const absPath = resolveProjectPath(dirRes.prefix, path);
    const [stat, content] = await Promise.all([
      stub.stat(absPath),
      stub.readFile(absPath),
    ]);
    if (!stat) return c.json({ error: "Not found" }, 404);
    return c.json({ path, content, stat });
  }),
);

// Best-effort mime type from file extension. The Workspace stores
// whatever mime type the writer passed (could be empty for
// agent-authored files); falling back to octet-stream makes the
// browser download instead of rendering, which breaks <img>.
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

// Stream a single file's raw bytes — used by the image preview in the
// web file viewer. Distinct from /file (JSON wrapper around the text
// content) because binary files can't round-trip cleanly as UTF-8 and
// the browser needs a real Content-Type to render an <img> / video /
// pdf inline.
projectsRouter.get("/:projectId/file/bytes", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const projectId = c.req.param("projectId");
    const project = await projectService.getProject(db, projectId);
    if (!project) return c.json({ error: "Not found" }, 404);

    const path = c.req.query("path");
    if (!path) return c.json({ error: "path query required" }, 400);

    const dirRes = await projectDirOr404(db, c, projectId);
    if (dirRes instanceof Response) return dirRes;

    const stub = await getAgentByName(c.env.UserWorkspace, user.id);
    const absPath = resolveProjectPath(dirRes.prefix, path);
    // The underlying @cloudflare/shell Workspace throws an ENOENT
    // error rather than returning null when the file's missing; catch
    // it so we 404 cleanly instead of bubbling as a 500.
    let stat: Awaited<ReturnType<typeof stub.stat>>;
    let bytes: Uint8Array | null;
    try {
      [stat, bytes] = await Promise.all([
        stub.stat(absPath),
        stub.readFileBytes(absPath),
      ]);
    } catch {
      return c.json({ error: "Not found" }, 404);
    }
    if (!stat || !bytes) return c.json({ error: "Not found" }, 404);

    const mimeType = inferMimeType(stat.mimeType, path);
    // ETag prefix bumped to v2 when Content-Disposition landed so
    // previously cached entries (saved as "bytes" because they
    // pre-date the C-D header) get re-fetched instead of revalidating
    // off the old response.
    const etag = `"v2-${stat.updatedAt}"`;
    if (c.req.header("If-None-Match") === etag) {
      return new Response(null, { status: 304 });
    }
    // Content-Disposition: inline + filename gives the browser the
    // real basename for both inline preview and save-as. Without it
    // the URL's last segment is used and downloads show up as
    // "bytes". The filename* RFC 5987 form carries the UTF-8 form
    // for non-ASCII names; the plain filename= falls back to a
    // best-effort ASCII version for older clients.
    const filename = path.split("/").pop() || "file";
    const asciiName = filename.replace(/[^\x20-\x7e]/g, "_");
    const disposition =
      `inline; filename="${asciiName.replace(/["\\]/g, "_")}"; ` +
      `filename*=UTF-8''${encodeURIComponent(filename)}`;
    // Wrap in Blob to nail down the Content-Type and avoid any
    // DO-RPC quirks around how a returned Uint8Array view feeds into
    // the Response body. Blob also handles Content-Length itself.
    return new Response(new Blob([bytes], { type: mimeType }), {
      headers: {
        "Cache-Control": "private, max-age=60",
        "Content-Disposition": disposition,
        ETag: etag,
      },
    });
  }),
);


// Manual file/dir deletion. UserWorkspace.rm fires the workspace's
// onChange listener and the file-tree query invalidates automatically
// over WS.
//
// `?recursive=true` is required to drop a directory — without it the
// underlying workspace rm refuses to walk into children, mirroring
// POSIX `rm` vs. `rm -r`. `force=true` swallows ENOENT so a
// best-effort delete from the UI doesn't 500 on a row that vanished
// during a race.
projectsRouter.delete("/:projectId/file", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const projectId = c.req.param("projectId");
    const project = await projectService.getProject(db, projectId);
    if (!project) return c.json({ error: "Not found" }, 404);

    const path = c.req.query("path");
    if (!path) return c.json({ error: "path query required" }, 400);

    const recursive = c.req.query("recursive") === "true";

    const dirRes = await projectDirOr404(db, c, projectId);
    if (dirRes instanceof Response) return dirRes;

    const stub = await getAgentByName(c.env.UserWorkspace, user.id);
    const absPath = resolveProjectPath(dirRes.prefix, path);
    try {
      await stub.rm(absPath, { recursive, force: true });
    } catch (err) {
      // Surface the workspace's error verbatim so the UI can warn
      // "this is a non-empty directory, pass recursive=true". The DO
      // throws plain Errors for things like EISDIR / ENOTEMPTY.
      const message = err instanceof Error ? err.message : String(err);
      return c.json({ error: message }, 400);
    }
    return c.json({ ok: true });
  }),
);
