import { Hono } from "hono";
import { sweepUserSandboxes } from "../agent/sandbox/gc";
import {
  destroySandbox,
  isSandboxRunning,
  purgeSandbox,
  sandboxKeyForProject,
} from "../agent/sandbox/provision";
import {
  dropBackup,
  getSandboxRow,
  listSandboxes,
  type SandboxRow,
} from "../agent/sandbox/registry";
import { snapshotSandbox } from "../agent/sandbox/snapshot";
import {
  agentSandboxEnabled,
  ensureWorkbenchReady,
  type SandboxToolDepsInput,
} from "../agent/sandbox/tool-deps";
import type { TenantDb } from "../db";
import {
  BillingLimitError,
  billingLimitErrorToHttpResponse,
} from "../lib/billing/errors";
import { assertCanUseBillingFeature } from "../lib/billing/plan-features";
import { broadcastToUser } from "../lib/broadcast";
import {
  type RouteCtx,
  type RouteEnv,
  withAuthedTenantDb,
} from "../lib/with-auth";
import * as agentService from "../services/agent";
import * as agentTaskService from "../services/agent-task";
import * as projectService from "../services/project";
import * as taskService from "../services/task";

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
      postgres: c.env.HYPERDRIVE,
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
  db: TenantDb,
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
  db: TenantDb,
  opts: { revives: boolean },
): Promise<GateResult> {
  const sandboxKey = c.req.param("sandboxKey");
  if (!sandboxKey)
    return { error: c.json({ error: "sandbox not found" }, 404) };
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
  db: TenantDb,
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
  db: TenantDb,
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
  db: TenantDb,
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
  db: TenantDb,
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
  db: TenantDb,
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
  db: TenantDb,
  ref: WorkbenchRef,
): Promise<Response> {
  const sandbox = await ensureWorkbenchReady(depsInput(c, user.id, db, ref));
  return sandbox.fetch(c.req.raw);
}

async function opCreate(
  c: RouteCtx,
  user: { id: string },
  db: TenantDb,
  ref: WorkbenchRef,
): Promise<Response> {
  await ensureWorkbenchReady(depsInput(c, user.id, db, ref));
  return c.json({ ok: true });
}

async function opSnapshot(
  c: RouteCtx,
  db: TenantDb,
  ref: WorkbenchRef,
): Promise<Response> {
  await snapshotSandbox(c.env, db, ref.sandboxKey);
  return c.json({ ok: true });
}

sandboxRouter.get("/", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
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
  db: TenantDb,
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
    db: TenantDb,
    op: { revives: boolean; creates: boolean },
  ) => Promise<GateResult>,
): void {
  for (const name of ops) {
    const { method, revives, handler } = OPS[name];
    const creates = "creates" in OPS[name];
    const route = (c: RouteCtx) =>
      withAuthedTenantDb(c, async (user, db) => {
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
  ["status", "stop", "restart", "terminal"],
  (c, user, db, op) => gateByRun(c, user, db, op.revives),
);

sandboxRouter.delete("/by-key/:sandboxKey", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
    const g = await gateByKey(c, user, db, { revives: false });
    if ("error" in g) return g.error;
    await purgeSandbox(c.env, db, g.sandboxKey);
    return c.json({ ok: true });
  }),
);
