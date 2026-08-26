
import { Hono } from "hono";
import { resolveFilePreviewMimeType } from "@liaoran/shared/files/preview-mime";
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
import * as taskService from "../services/task";
import {
  EMBEDDABLE_ISOLATION_HEADERS,
  inlineDispositionFor,
} from "../lib/content-disposition";
import { broadcastToUser } from "../lib/broadcast";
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

  row?: SandboxRow;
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
  return { sandboxKey, projectId };
}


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


function depsInput(
  c: RouteCtx,
  userId: string,
  db: UserDb,
  ref: WorkbenchRef,
): SandboxToolDepsInput {
  return {
    env: c.env,
    db,
    userId,
    sandboxKey: ref.sandboxKey,
    projectId: ref.projectId,
  };
}



async function opStatus(
  c: RouteCtx,
  db: UserDb,
  ref: WorkbenchRef,
): Promise<Response> {
  const row = ref.row ?? (await getSandboxRow(db, ref.sandboxKey));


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
  user: { id: string },
  db: UserDb,
  ref: WorkbenchRef,
): Promise<Response> {




  await snapshotSandbox(c.env, db, ref.sandboxKey);
  await destroySandbox(c.env, db, ref.sandboxKey, {
    keepRegistryRow: true,
  });

  await broadcastToUser(c.env.UserData, user.id, {
    type: "sandbox.status-changed",
    sandboxKey: ref.sandboxKey,
    projectId: ref.projectId,
    status: "stopped",
  }).catch(() => {});
  return c.json({ ok: true });
}

async function opRestart(
  c: RouteCtx,
  user: { id: string },
  db: UserDb,
  ref: WorkbenchRef,
): Promise<Response> {


  await dropBackup(c.env, db, ref.sandboxKey);
  await destroySandbox(c.env, db, ref.sandboxKey);
  await ensureWorkbenchReady(depsInput(c, user.id, db, ref));
  return c.json({ ok: true });
}

async function opTerminal(
  c: RouteCtx,
  user: { id: string },
  db: UserDb,
  ref: WorkbenchRef,
): Promise<Response> {



  const sandbox = await ensureWorkbenchReady(depsInput(c, user.id, db, ref));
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
  const sandbox = await ensureWorkbenchReady(depsInput(c, user.id, db, ref));


  const listing = await sandbox.listFiles(path, { includeHidden: true });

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
  const sandbox = await ensureWorkbenchReady(depsInput(c, user.id, db, ref));
  const { content } = await sandbox.readFile(path);
  return c.json({ content });
}


async function opFileBytes(
  c: RouteCtx,
  user: { id: string },
  db: UserDb,
  ref: WorkbenchRef,
): Promise<Response> {
  const path = c.req.query("path");
  if (!path) return c.json({ error: "path is required" }, 400);
  containerExportGuard(path);
  const sandbox = await ensureWorkbenchReady(depsInput(c, user.id, db, ref));
  let file: { content: ReadableStream<Uint8Array>; size: number; mimeType: string };
  try {
    file = await sandbox.readFile(path, { encoding: "none" });
  } catch {
    return c.json({ error: "Not found" }, 404);
  }


  return new Response(file.content, {
    headers: {
      "Content-Type": resolveFilePreviewMimeType(path, file.mimeType),
      "Content-Length": String(file.size),
      "Content-Disposition": inlineDispositionFor(
        path.split("/").pop() || "file",
      ),

      ...EMBEDDABLE_ISOLATION_HEADERS,
    },
  });
}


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
  const sandbox = await ensureWorkbenchReady(depsInput(c, user.id, db, ref));


  const parent = path.slice(0, path.lastIndexOf("/"));
  if (parent && parent !== "/workspace") {
    await sandbox.mkdir(parent, { recursive: true });
  }
  await sandbox.writeFile(path, body);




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
  const sandbox = await ensureWorkbenchReady(depsInput(c, user.id, db, ref));
  await sandbox.mkdir(path, { recursive: true });
  c.executionCtx.waitUntil(
    snapshotSandboxCoalesced(c.env, db, ref.sandboxKey),
  );
  return c.json({ ok: true, path });
}


async function opCreate(
  c: RouteCtx,
  user: { id: string },
  db: UserDb,
  ref: WorkbenchRef,
): Promise<Response> {
  await ensureWorkbenchReady(depsInput(c, user.id, db, ref));
  return c.json({ ok: true });
}


async function opSnapshot(
  c: RouteCtx,
  db: UserDb,
  ref: WorkbenchRef,
): Promise<Response> {
  await snapshotSandbox(c.env, db, ref.sandboxKey);
  return c.json({ ok: true });
}





sandboxRouter.get("/", (c) =>
  withAuthedUserDb(c, async (user, db) => {




    c.executionCtx.waitUntil(sweepUserSandboxes(c.env, db, user.id));
    const rows = await listSandboxes(db);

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
    handler: (c, user, db, ref) => opStop(c, user, db, ref),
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

    creates?: boolean;
    handler: OpHandler;
  }
>;

type OpName = keyof typeof OPS;
const ALL_OPS = Object.keys(OPS) as OpName[];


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


registerOps("/by-key/:sandboxKey", EXISTING_ONLY_OPS, (c, user, db, op) =>
  gateByKey(c, user, db, { revives: op.revives }),
);


registerOps("/by-project/:projectId", ALL_OPS, (c, user, db, op) =>
  gateByProject(c, user, db, op),
);





registerOps(
  "/:agentTaskId",
  ["status", "stop", "restart", "terminal", "files", "file", "file/bytes"],
  (c, user, db, op) => gateByRun(c, user, db, op.revives),
);



sandboxRouter.delete("/by-key/:sandboxKey", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const g = await gateByKey(c, user, db, { revives: false });
    if ("error" in g) return g.error;
    await purgeSandbox(c.env, db, g.sandboxKey);
    return c.json({ ok: true });
  }),
);
