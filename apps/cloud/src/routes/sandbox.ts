/**
 * Sandbox Task Workbench routes. Three addressings share one set of
 * operations:
 *
 * - `/:agentTaskId/…` — from a task's run (task detail panel).
 *   Gate: auth → run ownership → plan gate → agent allowlist →
 *   task→project→workbench-key resolution.
 * - `/by-key/:sandboxKey/…` — from the sandbox management page.
 *   Gate: auth → registry-row ownership; container-reviving ops
 *   (terminal / files / file / restart) additionally pass the plan
 *   gate. Status / stop / purge stay ungated — a downgraded user
 *   must still see and clean up what they created.
 * - `/by-project/:projectId/…` — from the project page's sandbox
 *   entry. Gate: auth → project ownership (per-user DB lookup), plan
 *   gate on reviving ops like by-key. No registry row required:
 *   ensureWorkbenchReady provisions on first touch, so every project
 *   has a workbench entry before any agent run created one.
 */
import { Hono } from "hono";
import { assertCanUseBillingFeature } from "../lib/billing/plan-features";
import {
  BillingLimitError,
  billingLimitErrorToHttpResponse,
} from "../lib/billing/errors";
import { type RouteCtx, type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import type { UserDb } from "../lib/user-db";
import * as agentService from "../services/agent";
import * as agentTaskService from "../services/agent-task";
import * as projectService from "../services/project";
import * as projectWorkspaceService from "../services/project-workspace";
import * as taskService from "../services/task";
import { attachmentPathsOf } from "../lib/agent-tools/attachments";
import { inlineDispositionFor } from "../lib/content-disposition";
import {
  destroySandbox,
  isSandboxRunning,
  purgeSandbox,
  sandboxKeyForProject,
} from "../agent/sandbox/provision";
import { sweepUserSandboxes } from "../agent/sandbox/gc";
import {
  dropBackup,
  getSandboxRow,
  listSandboxes,
  type SandboxRow,
} from "../agent/sandbox/registry";
import {
  snapshotSandbox,
  snapshotSandboxCoalesced,
} from "../agent/sandbox/snapshot";
import {
  assertContainerBrowsePath,
  containerExportGuard,
} from "../agent/sandbox/staging";
import {
  agentSandboxEnabled,
  ensureWorkbenchReady,
  type SandboxToolDepsInput,
} from "../agent/sandbox/tool-deps";

export const sandboxRouter = new Hono<{ Bindings: RouteEnv }>();

interface WorkbenchRef {
  sandboxKey: string;
  projectId: string;
  /** Registry row when the gate already fetched it (by-key always
   * does) — opStatus reuses it instead of a second user-DO trip on
   * the 10s poll path. Set only when found (a null row 404s/403s in
   * the gate). */
  row?: SandboxRow;
  /** Hydrate inputs; only the run addressing has task attachments —
   * carried here so depsInput never re-fetches the task row. */
  attachmentPaths?: string[];
}

type GateResult = { error: Response } | WorkbenchRef;

async function assertSandboxPlanFeature(
  c: RouteCtx,
  userId: string,
): Promise<Response | null> {
  try {
    await assertCanUseBillingFeature({
      env: c.env,
      controlDb: c.env.liaoran_control,
      userId,
      feature: "sandbox",
    });
    return null;
  } catch (error) {
    if (error instanceof BillingLimitError) {
      const r = billingLimitErrorToHttpResponse(error);
      return c.json(r.body, r.status);
    }
    throw error;
  }
}

/** Run addressing: `/:agentTaskId/…`. */
async function gateByRun(
  c: RouteCtx,
  user: { id: string },
  db: UserDb,
  revives: boolean,
): Promise<GateResult> {
  const agentTaskId = c.req.param("agentTaskId");
  if (!agentTaskId) {
    return { error: c.json({ error: "agent task not found" }, 404) };
  }
  const agentTask = await agentTaskService.getAgentTask(db, agentTaskId);
  if (!agentTask) {
    return { error: c.json({ error: "agent task not found" }, 404) };
  }
  // Independent lookups (plan gate, agent allowlist, bound task) —
  // this gate sits on the panel's 10s status poll, keep it one trip.
  const taskId = agentTask.taskId ?? null;
  const [blocked, agent, task] = await Promise.all([
    assertSandboxPlanFeature(c, user.id),
    agentService.getAgent(db, agentTask.agentId),
    taskId ? taskService.getTask(db, taskId).catch(() => null) : null,
  ]);
  if (blocked) return { error: blocked };
  if (!agentSandboxEnabled(agent?.botConfig?.tools ?? null)) {
    return {
      error: c.json(
        {
          error: "the agent's tool allowlist excludes the sandbox",
          code: "sandbox_not_enabled",
        },
        403,
      ),
    };
  }
  const projectId = task?.projectId ?? null;
  // No general workbench: sandbox surfaces exist only for
  // project-bound runs.
  if (!projectId) {
    return {
      error: c.json(
        {
          error: "sandbox requires a project-bound task",
          code: "sandbox_requires_project",
        },
        403,
      ),
    };
  }
  const sandboxKey = await sandboxKeyForProject(user.id, projectId);
  // Creation is an explicit project-settings action — reviving ops
  // must not conjure a workbench that was never created (or that GC
  // already reclaimed).
  if (revives && !(await getSandboxRow(db, sandboxKey))) {
    return {
      error: c.json(
        {
          error: "this project has no sandbox — create it in project settings",
          code: "sandbox_not_created",
        },
        403,
      ),
    };
  }
  return {
    sandboxKey,
    projectId,
    attachmentPaths: attachmentPathsOf(task?.attachments),
  };
}

/** Key addressing: `/by-key/:sandboxKey/…` (management page).
 * Ownership is implicit: the lookup runs in the CALLER's user DB. */
async function gateByKey(
  c: RouteCtx,
  user: { id: string },
  db: UserDb,
  opts: { revives: boolean },
): Promise<GateResult> {
  const sandboxKey = c.req.param("sandboxKey");
  if (!sandboxKey) return { error: c.json({ error: "sandbox not found" }, 404) };
  const row = await getSandboxRow(db, sandboxKey);
  if (!row) {
    return { error: c.json({ error: "sandbox not found" }, 404) };
  }
  if (opts.revives) {
    const blocked = await assertSandboxPlanFeature(c, user.id);
    if (blocked) return { error: blocked };
  }
  return { sandboxKey, projectId: row.projectId, row };
}

/** Project addressing: `/by-project/:projectId/…`. Ownership falls out
 * of the per-user DB — a foreign projectId simply doesn't resolve. */
async function gateByProject(
  c: RouteCtx,
  user: { id: string },
  db: UserDb,
  opts: { revives: boolean; creates: boolean },
): Promise<GateResult> {
  const projectId = c.req.param("projectId");
  if (!projectId) return { error: c.json({ error: "project not found" }, 404) };
  const project = await projectService
    .getProject(db, projectId)
    .catch(() => null);
  if (!project) return { error: c.json({ error: "project not found" }, 404) };
  if (opts.revives) {
    const blocked = await assertSandboxPlanFeature(c, user.id);
    if (blocked) return { error: blocked };
  }
  const sandboxKey = await sandboxKeyForProject(user.id, projectId);
  // Only the explicit create op may bring a workbench into existence;
  // every other provisioning op requires it to already be there.
  if (opts.revives && !opts.creates) {
    const row = await getSandboxRow(db, sandboxKey);
    if (!row) {
      return {
        error: c.json(
          {
            error:
              "this project has no sandbox — create it in project settings",
            code: "sandbox_not_created",
          },
          403,
        ),
      };
    }
  }
  return { sandboxKey, projectId };
}

/** The same hydrate context beforeTurn builds — every route provisions
 * through the identical ensureWorkbenchReady path. */
async function depsInput(
  c: RouteCtx,
  userId: string,
  db: UserDb,
  ref: WorkbenchRef,
): Promise<SandboxToolDepsInput> {
  const projectDir =
    (
      await projectWorkspaceService
        .getDefaultWorkspace(db, ref.projectId)
        .catch(() => null)
    )?.path ?? null;
  return {
    env: c.env,
    db,
    userId,
    sandboxKey: ref.sandboxKey,
    projectId: ref.projectId,
    projectDir,
    attachmentPaths: ref.attachmentPaths ?? [],
  };
}

// ── Shared operations ─────────────────────────────────────

async function opStatus(
  c: RouteCtx,
  db: UserDb,
  ref: WorkbenchRef,
): Promise<Response> {
  const row = ref.row ?? (await getSandboxRow(db, ref.sandboxKey));
  // Liveness is probed, not stored: auto-sleep (10m) and GC would make
  // any registry flag lie. The probe never boots the container.
  const running = row ? await isSandboxRunning(c.env, ref.sandboxKey) : false;
  return c.json({
    exists: !!row,
    status: !row ? "none" : running ? "running" : "stopped",
    hasSnapshot: !!row?.backupJson,
    lastUsedAt: row?.lastUsedAt ?? null,
  });
}

async function opStop(
  c: RouteCtx,
  db: UserDb,
  ref: WorkbenchRef,
): Promise<Response> {
  // Snapshot first, keep the registry row: Stop frees the container
  // but the workspace comes back on the next touch via restore.
  // NOTE: this stops the PROJECT workbench — any other live run in
  // this project sees its exec fail (as data).
  await snapshotSandbox(c.env, db, ref.sandboxKey);
  await destroySandbox(c.env, db, ref.sandboxKey, {
    keepRegistryRow: true,
  });
  return c.json({ ok: true });
}

async function opRestart(
  c: RouteCtx,
  user: { id: string },
  db: UserDb,
  ref: WorkbenchRef,
): Promise<Response> {
  // Restart = deliberate fresh start: drop the snapshot (handle + R2
  // objects together) so provisioning falls through to a clean hydrate.
  await dropBackup(c.env, db, ref.sandboxKey);
  await destroySandbox(c.env, db, ref.sandboxKey);
  await ensureWorkbenchReady(await depsInput(c, user.id, db, ref));
  return c.json({ ok: true });
}

async function opTerminal(
  c: RouteCtx,
  user: { id: string },
  db: UserDb,
  ref: WorkbenchRef,
): Promise<Response> {
  // Restore-on-touch: a stopped/slept workbench comes back from its
  // snapshot before the terminal attaches. Pass the RAW request —
  // cloning detaches the WS socket from CF's runtime.
  const sandbox = await ensureWorkbenchReady(await depsInput(c, user.id, db, ref));
  const session = await sandbox
    .getSession("user")
    .catch(() => sandbox.createSession({ id: "user", cwd: "/workspace" }));
  return session.terminal(c.req.raw);
}

async function opFiles(
  c: RouteCtx,
  user: { id: string },
  db: UserDb,
  ref: WorkbenchRef,
): Promise<Response> {
  const path = c.req.query("path") ?? "/workspace";
  assertContainerBrowsePath(path);
  const sandbox = await ensureWorkbenchReady(await depsInput(c, user.id, db, ref));
  // includeHidden: dotfiles (.env, .gitignore, …) are exactly what a
  // container file browser must show; the SDK default hides them.
  const listing = await sandbox.listFiles(path, { includeHidden: true });
  // Normalize the SDK's FileInfo to the client shape.
  return c.json(
    listing.files.map((f) => ({
      name: f.name,
      path: f.absolutePath,
      isDirectory: f.type === "directory",
      size: f.size,
      modifiedAt: f.modifiedAt,
    })),
  );
}

async function opFile(
  c: RouteCtx,
  user: { id: string },
  db: UserDb,
  ref: WorkbenchRef,
): Promise<Response> {
  const path = c.req.query("path");
  if (!path) return c.json({ error: "path is required" }, 400);
  containerExportGuard(path);
  const sandbox = await ensureWorkbenchReady(await depsInput(c, user.id, db, ref));
  const { content } = await sandbox.readFile(path);
  return c.json({ content });
}

/** Direct binary download from the container — no export-to-workspace
 * round trip. `encoding: "none"` (rpc transport) streams raw bytes
 * over the capnp channel — no SSE framing, no base64. */
async function opFileBytes(
  c: RouteCtx,
  user: { id: string },
  db: UserDb,
  ref: WorkbenchRef,
): Promise<Response> {
  const path = c.req.query("path");
  if (!path) return c.json({ error: "path is required" }, 400);
  containerExportGuard(path);
  const sandbox = await ensureWorkbenchReady(await depsInput(c, user.id, db, ref));
  let file: { content: ReadableStream<Uint8Array>; size: number; mimeType: string };
  try {
    file = await sandbox.readFile(path, { encoding: "none" });
  } catch {
    return c.json({ error: "Not found" }, 404);
  }
  // inline, like the workspace bytes route: lets <img>/<iframe>
  // preview render; downloads still work via <a download> (same-origin).
  return new Response(file.content, {
    headers: {
      "Content-Type": file.mimeType || "application/octet-stream",
      "Content-Length": String(file.size),
      "Content-Disposition": inlineDispositionFor(
        path.split("/").pop() || "file",
      ),
    },
  });
}

/** Raw-body streaming upload into the container. `writeFile` with a
 * ReadableStream rides the rpc transport's writeFileStream — no
 * buffering, no base64. Overwrite semantics (matches `writeFile`). */
async function opFileUpload(
  c: RouteCtx,
  user: { id: string },
  db: UserDb,
  ref: WorkbenchRef,
): Promise<Response> {
  const path = c.req.query("path");
  if (!path) return c.json({ error: "path is required" }, 400);
  containerExportGuard(path);
  const body = c.req.raw.body;
  if (!body) return c.json({ error: "request body is required" }, 400);
  const sandbox = await ensureWorkbenchReady(await depsInput(c, user.id, db, ref));
  // Folder uploads carry nested relative paths — create the parent so
  // the tree survives instead of flattening/overwriting basenames.
  const parent = path.slice(0, path.lastIndexOf("/"));
  if (parent && parent !== "/workspace") {
    await sandbox.mkdir(parent, { recursive: true });
  }
  await sandbox.writeFile(path, body);
  // User-driven writes deserve durability: the container-recycle
  // window would otherwise eat anything uploaded between agent runs.
  // Coalesced — an N-file drop costs at most two squashes and never
  // drops trailing writes.
  c.executionCtx.waitUntil(
    snapshotSandboxCoalesced(c.env, db, ref.sandboxKey),
  );
  return c.json({ ok: true, path });
}

async function opMkdir(
  c: RouteCtx,
  user: { id: string },
  db: UserDb,
  ref: WorkbenchRef,
): Promise<Response> {
  const path = c.req.query("path");
  if (!path) return c.json({ error: "path is required" }, 400);
  containerExportGuard(path);
  const sandbox = await ensureWorkbenchReady(await depsInput(c, user.id, db, ref));
  await sandbox.mkdir(path, { recursive: true });
  c.executionCtx.waitUntil(
    snapshotSandboxCoalesced(c.env, db, ref.sandboxKey),
  );
  return c.json({ ok: true, path });
}

/** Explicit user-initiated provisioning (project settings page) —
 * the ONLY way a workbench comes into existence. Everything else
 * (agent exec, terminal, files) requires the registry row. */
async function opCreate(
  c: RouteCtx,
  user: { id: string },
  db: UserDb,
  ref: WorkbenchRef,
): Promise<Response> {
  await ensureWorkbenchReady(await depsInput(c, user.id, db, ref));
  return c.json({ ok: true });
}

/** Explicit snapshot — the workbench UI fires it when the user leaves
 * the page, closing the "terminal work → auto-sleep" loss window.
 * Safe no-op when the container isn't running (see snapshotSandbox). */
async function opSnapshot(
  c: RouteCtx,
  db: UserDb,
  ref: WorkbenchRef,
): Promise<Response> {
  await snapshotSandbox(c.env, db, ref.sandboxKey);
  return c.json({ ok: true });
}

// ── User-level routes ─────────────────────────────────────

// List the caller's workbenches. Deliberately NOT plan-gated: a
// downgraded user must still see (and clean up) what they created.
sandboxRouter.get("/", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    // Lazy GC off the response path: the list is polled every 30s,
    // while expiry moves on a 24h/30d timescale — an expired row
    // showing for one more poll cycle is irrelevant. Throttled
    // per-isolate inside the sweep.
    c.executionCtx.waitUntil(sweepUserSandboxes(c.env, db, user.id));
    const rows = await listSandboxes(db);
    // Same probed liveness as opStatus, fanned out per row.
    const running = await Promise.all(
      rows.map((r) => isSandboxRunning(c.env, r.sandboxKey)),
    );
    return c.json(
      rows.map((r, i) => ({
        sandboxKey: r.sandboxKey,
        projectId: r.projectId,
        status: running[i] ? ("running" as const) : ("stopped" as const),
        hasSnapshot: !!r.backupJson,
        createdAt: r.createdAt,
        lastUsedAt: r.lastUsedAt,
      })),
    );
  }),
);

// ── Route wiring ──────────────────────────────────────────
// One op table × three addressings. Each op's method and plan-gate
// policy (`revives`: container-reviving ops are the paid surface) is
// declared exactly once; the addressings differ only in their gate.

type OpHandler = (
  c: RouteCtx,
  user: { id: string },
  db: UserDb,
  ref: WorkbenchRef,
) => Promise<Response>;

const OPS = {
  status: {
    method: "get",
    revives: false,
    handler: (c, _user, db, ref) => opStatus(c, db, ref),
  },
  stop: {
    method: "post",
    revives: false,
    handler: (c, _user, db, ref) => opStop(c, db, ref),
  },
  restart: { method: "post", revives: true, handler: opRestart },
  terminal: { method: "get", revives: true, handler: opTerminal },
  files: { method: "get", revives: true, handler: opFiles },
  file: { method: "get", revives: true, handler: opFile },
  "file/bytes": { method: "get", revives: true, handler: opFileBytes },
  upload: { method: "post", revives: true, handler: opFileUpload },
  mkdir: { method: "post", revives: true, handler: opMkdir },
  snapshot: {
    method: "post",
    revives: false,
    handler: (c, _user, db, ref) => opSnapshot(c, db, ref),
  },
  create: { method: "post", revives: true, creates: true, handler: opCreate },
} satisfies Record<
  string,
  {
    method: "get" | "post";
    revives: boolean;
    /** May bring a workbench into existence (create only). */
    creates?: boolean;
    handler: OpHandler;
  }
>;

type OpName = keyof typeof OPS;
const ALL_OPS = Object.keys(OPS) as OpName[];
// Only the project addressing exposes create — by-key rows exist by
// definition and runs must never provision.
const EXISTING_ONLY_OPS = ALL_OPS.filter((n) => n !== "create");

function registerOps(
  prefix: string,
  ops: readonly OpName[],
  gate: (
    c: RouteCtx,
    user: { id: string },
    db: UserDb,
    op: { revives: boolean; creates: boolean },
  ) => Promise<GateResult>,
): void {
  for (const name of ops) {
    const { method, revives, handler } = OPS[name];
    const creates = "creates" in OPS[name];
    const route = (c: RouteCtx) =>
      withAuthedUserDb(c, async (user, db) => {
        const g = await gate(c, user, db, { revives, creates });
        if ("error" in g) return g.error;
        return (handler as OpHandler)(c, user, db, g);
      });
    if (method === "get") sandboxRouter.get(`${prefix}/${name}`, route);
    else sandboxRouter.post(`${prefix}/${name}`, route);
  }
}

// Management page: full surface over EXISTING workbenches.
registerOps("/by-key/:sandboxKey", EXISTING_ONLY_OPS, (c, user, db, op) =>
  gateByKey(c, user, db, { revives: op.revives }),
);
// Project addressing: the same surface PLUS the explicit create op
// (project settings page) — the only path that provisions anew.
registerOps("/by-project/:projectId", ALL_OPS, (c, user, db, op) =>
  gateByProject(c, user, db, op),
);
// Task detail panel: read/terminal surface only — upload/mkdir/
// snapshot are management-page and project-entry affordances
// (deliberate omission, not drift). gateByRun plan-gates every op
// itself. Registered LAST: `/:agentTaskId` would otherwise shadow
// the static prefixes.
registerOps(
  "/:agentTaskId",
  ["status", "stop", "restart", "terminal", "files", "file", "file/bytes"],
  (c, user, db, op) => gateByRun(c, user, db, op.revives),
);

// Full cleanup of ONE workbench (container + registry row + R2
// snapshot — nothing restorable afterwards). Ungated like the list.
sandboxRouter.delete("/by-key/:sandboxKey", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const g = await gateByKey(c, user, db, { revives: false });
    if ("error" in g) return g.error;
    await purgeSandbox(c.env, db, g.sandboxKey);
    return c.json({ ok: true });
  }),
);
