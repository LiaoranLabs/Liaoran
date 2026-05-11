import { zValidator } from "@hono/zod-validator";
import {
  ACTIVE_AGENT_TASK_STATUSES,
  CreateAgentInput,
  UpdateAgentInput,
} from "@liaoran/shared";
import { getAgentByName } from "agents";
import { Hono } from "hono";
import {
  applyProviderFallback,
  resolveDispatchBinding,
} from "../lib/ai-providers";
import { broadcastToUser } from "../lib/broadcast";
import { DEFAULT_PERSONAS } from "../lib/personas";
import { withAuthedUserDb } from "../lib/with-auth";
import * as agentService from "../services/agent";
import * as agentTaskService from "../services/agent-task";
import * as projectService from "../services/project";
import * as taskService from "../services/task";
import { purgeAgentArtifacts } from "../lib/purge-artifacts";
import {
  abortActiveTasksForTask,
  queueAgentTaskForTask,
} from "../services/task-workflow";

export const agentsRouter = new Hono<{ Bindings: Env }>();

// ── Personas (Record shape, mirrors apps/server's /agents/personas) ──

// apps/web's use-personas.ts hits this endpoint and expects a
// Record<key, { persona, systemPrompt, tools }>. The standalone
// /api/personas endpoint returns an array — both shapes are wired.
agentsRouter.get("/personas", (c) =>
  withAuthedUserDb(c, async () => {
    const resolved: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(DEFAULT_PERSONAS)) {
      resolved[key] = { ...value };
    }
    return c.json(resolved);
  }),
);

// ── Agent task queries (under /agents/tasks) ──

// Defined before /:id rules so they don't collide. apps/web hits:
//   GET /agents/tasks?taskId=...
//   GET /agents/tasks?agentId=...
//   GET /agents/tasks/:agentTaskId
agentsRouter.get("/tasks", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const taskId = c.req.query("taskId") ?? undefined;
    const agentId = c.req.query("agentId") ?? undefined;
    const status = c.req.query("status") ?? undefined;
    const includeTotal = c.req.query("includeTotal") === "1";
    const limit = Math.min(
      Math.max(Number.parseInt(c.req.query("limit") ?? "20", 10) || 20, 1),
      100,
    );
    const offset = Math.max(
      Number.parseInt(c.req.query("offset") ?? "0", 10) || 0,
      0,
    );

    if (taskId) {
      return c.json(await agentService.listTasksForCard(db, taskId, status));
    }

    if (agentId) {
      const rows = await agentService.listTasksForAgent(db, agentId, {
        status,
        limit,
        offset,
      });
      if (includeTotal) {
        const total = await agentService.countTasksForAgent(
          db,
          agentId,
          status,
        );
        return c.json({ rows, total });
      }
      return c.json(rows);
    }

    const accessibleIds = await agentService.listAccessibleAgentIds(
      db,
      user.id,
    );
    // Virtual status: "active" expands to ACTIVE_AGENT_TASK_STATUSES
    // (pending / running / discussion). Lets the task list query
    // just the currently-busy agent_tasks without surfacing every
    // historical row.
    const statusFilter =
      status === "active"
        ? [...ACTIVE_AGENT_TASK_STATUSES]
        : status;
    const rows = await agentService.listTasksForAgentIds(
      db,
      accessibleIds,
      statusFilter,
    );
    return c.json(rows);
  }),
);

agentsRouter.get("/tasks/:agentTaskId", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const agentTaskId = c.req.param("agentTaskId");
    const row = await agentTaskService.getAgentTask(db, agentTaskId);
    if (!row) return c.json({ error: "Not found" }, 404);
    const agent = await agentService.getAgent(db, row.agentId);

    // Effective workspace binding for the run — same priority chain
    // `beforeTurn` uses (set_workspace override → task.projectId →
    // per-task scratch). Bundled here so the transcript chip can
    // label file-producing tool calls without a second fetch.
    const stub = await getAgentByName(c.env.LiaoranTaskAgent, agentTaskId);
    const { currentWorkspaceProjectId } = await stub.getWorkspaceBindingMeta();
    let workspaceProjectId: string | null = currentWorkspaceProjectId ?? null;
    if (!workspaceProjectId && row.taskId) {
      const task = await taskService.getTask(db, row.taskId);
      if (task?.projectId) workspaceProjectId = task.projectId;
    }
    let workspaceProjectName: string | null = null;
    if (workspaceProjectId) {
      const project = await projectService.getProject(db, workspaceProjectId);
      workspaceProjectName = project?.name ?? null;
    }

    return c.json({
      ...row,
      agentName: agent?.name ?? null,
      workspaceProjectId,
      workspaceProjectName,
    });
  }),
);

// ── Agent-task workspace browse ──────────────────────────────
//
// Read-only file tree + file content for the agent terminal panel.
// RPCs into the LiaoranTaskAgent DO, which routes through its
// SwitchableWorkspace — so a project-bound run reflects the project
// workspace, an unbound run reflects the per-task scratch.

agentsRouter.get("/tasks/:agentTaskId/workspace/files", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const agentTaskId = c.req.param("agentTaskId");
    const row = await agentTaskService.getAgentTask(db, agentTaskId);
    if (!row) return c.json({ error: "Not found" }, 404);
    const dir = c.req.query("dir") ?? "/";
    const stub = await getAgentByName(c.env.LiaoranTaskAgent, agentTaskId);
    const entries = await stub.browseDir(dir);
    return c.json({ dir, entries });
  }),
);

agentsRouter.get("/tasks/:agentTaskId/workspace/file", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const agentTaskId = c.req.param("agentTaskId");
    const row = await agentTaskService.getAgentTask(db, agentTaskId);
    if (!row) return c.json({ error: "Not found" }, 404);
    const path = c.req.query("path");
    if (!path) return c.json({ error: "path query required" }, 400);
    const stub = await getAgentByName(c.env.LiaoranTaskAgent, agentTaskId);
    const { stat, content } = await stub.browseFile(path);
    if (!stat) return c.json({ error: "Not found" }, 404);
    return c.json({ path, content, stat });
  }),
);

// Manual file deletion. Routes through the DO so the workspace's
// onChange listener fires and the file-tree query invalidates
// automatically over WS.
agentsRouter.delete("/tasks/:agentTaskId/workspace/file", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const agentTaskId = c.req.param("agentTaskId");
    const row = await agentTaskService.getAgentTask(db, agentTaskId);
    if (!row) return c.json({ error: "Not found" }, 404);
    const path = c.req.query("path");
    if (!path) return c.json({ error: "path query required" }, 400);
    const stub = await getAgentByName(c.env.LiaoranTaskAgent, agentTaskId);
    await stub.deleteWorkspaceFile(path);
    return c.json({ ok: true });
  }),
);


// ── Agent CRUD ──

agentsRouter.get("/", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const rows = await agentService.listAgents(db);
    return c.json(rows.map((row) => applyProviderFallback(c.env, row)));
  }),
);

agentsRouter.post("/", zValidator("json", CreateAgentInput), (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const input = c.req.valid("json");
    const persona = DEFAULT_PERSONAS[input.persona];
    const systemPrompt = input.systemPrompt ?? persona?.systemPrompt ?? "";
    // Persona resolver returns []; honor whatever the caller passed.
    const tools = input.tools ?? persona?.tools ?? [];

    const created = await agentService.createAgent(db, {
      name: input.name,
      persona: input.persona,
      systemPrompt,
      tools,
      ...(input.provider ? { provider: input.provider } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.ollamaBaseUrl ? { ollamaBaseUrl: input.ollamaBaseUrl } : {}),
      ...(input.thinkingLevel ? { thinkingLevel: input.thinkingLevel } : {}),
    });
    const agent = applyProviderFallback(c.env, created);

    c.executionCtx.waitUntil(
      broadcastToUser(c.env.UserRoom, user.id, {
        type: "agent.created",
        agent,
      }),
    );

    return c.json(agent, 201);
  }),
);

agentsRouter.get("/:id", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const agent = await agentService.getAgent(db, c.req.param("id"));
    if (!agent) return c.json({ error: "Not found" }, 404);
    return c.json(applyProviderFallback(c.env, agent));
  }),
);

agentsRouter.patch("/:id", zValidator("json", UpdateAgentInput), (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const id = c.req.param("id");
    const input = c.req.valid("json");
    const updated = await agentService.updateAgent(db, id, input);
    if (!updated) return c.json({ error: "Not found" }, 404);
    const agent = applyProviderFallback(c.env, updated);

    c.executionCtx.waitUntil(
      broadcastToUser(c.env.UserRoom, user.id, {
        type: "agent.updated",
        agent,
      }),
    );

    return c.json(agent);
  }),
);

agentsRouter.delete("/:id", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const id = c.req.param("id");
    // Purge Cloudflare artifacts (DO sqlite + per-task R2 spill for
    // every run this agent ever did, including agent-chat sessions)
    // before D1 cascade. Project R2 prefixes are not touched —
    // workspaces are shared with the project, not owned by the agent.
    await purgeAgentArtifacts(c.env, db, id);

    const ok = await agentService.deleteAgent(db, id);
    if (!ok) return c.json({ error: "Not found" }, 404);

    c.executionCtx.waitUntil(
      broadcastToUser(c.env.UserRoom, user.id, {
        type: "agent.deleted",
        agentId: id,
      }),
    );

    return c.json({ ok: true });
  }),
);

// ── Run controls ─────────────────────────────────────────
//
// POST /:agentId/run starts an `execution` run of the agent on a
// specific task. The task must already be assigned to this agent and
// in any non-terminal status (anything but done/archived) — see
// queueAgentTaskForTask for the full validation set.
//
// Workspace binding: if the task belongs to a project, the dispatch
// snapshots `task.projectId` into `meta.currentWorkspaceProjectId` so
// `beforeTurn` priority 1 picks it up. This keeps `this.workspace`,
// `meta`, and the `get_current_workspace` tool consistent from turn 1
// — without the snapshot, beforeTurn would still swap via priority 2
// (`task.projectId` lookup), but `get_current_workspace` would report
// `bound: null`, confusing the agent into thinking it was unbound.
// Snapshotting also makes the binding sticky: a task moved to a
// different project mid-run keeps writing to the original.
//
// Aborts (POST /tasks/:id/stop) and chat-again were rewritten through
// other paths — see /tasks/:agentTaskId/stop and the chat resume flow.

agentsRouter.post("/:agentId/run", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const agentId = c.req.param("agentId");
    const body = await c.req
      .json<{ taskId?: string; triggerCommentId?: string }>()
      .catch(() => ({}) as { taskId?: string; triggerCommentId?: string });
    const taskId = body.taskId;
    if (!taskId) {
      return c.json({ error: "taskId is required" }, 400);
    }
    const triggerCommentId =
      typeof body.triggerCommentId === "string" && body.triggerCommentId
        ? body.triggerCommentId
        : null;

    const agent = await agentService.getAgent(db, agentId);
    if (!agent) return c.json({ error: "Agent not found" }, 404);
    const binding = resolveDispatchBinding(c.env, agent.botConfig);
    if (!binding) {
      return c.json(
        {
          error: `Agent ${agent.name} has no provider/model bound. Configure it in Settings before dispatching.`,
          code: "unbound_agent",
        },
        400,
      );
    }

    const result = await queueAgentTaskForTask(db, {
      taskId,
      agentId,
      triggerCommentId,
    });
    if (!result.ok) {
      const status =
        result.reason === "task_not_found" ||
        result.reason === "agent_not_found"
          ? 404
          : result.reason === "task_has_active_task" ||
              result.reason === "agent_has_active_task"
            ? 409
            : 400;
      return c.json(
        {
          error: result.message,
          code: "dispatch_failed",
          reason: result.reason,
        },
        status,
      );
    }

    const agentTaskId = result.taskId;

    // Snapshot the task's project so beforeTurn priority 1 catches it
    // and `get_current_workspace` reflects the binding from turn 1.
    // queueAgentTaskForTask already verified the task exists, so this
    // read is safe.
    const task = await taskService.getTask(db, taskId);
    const projectId = task?.projectId ?? null;

    // Comment-triggered dispatches get an explicit prompt nudge so
    // the agent reads the latest comment first instead of starting
    // from the original brief alone. task_view returns the recent
    // comment thread, so no extra plumbing — just tell the agent
    // where to look.
    const brief = triggerCommentId
      ? `The user just left a new comment on task ${taskId}. Read it via task_view (returns recent comments) and respond. The project workspace (if any) is already mounted as your file workspace.`
      : `Work on task ${taskId}. Look it up with task_view to see the title, description, and acceptance criteria; the project workspace (if any) is already mounted as your file workspace.`;

    const stub = await getAgentByName(c.env.LiaoranTaskAgent, agentTaskId);
    await stub.startTask({
      userId: user.id,
      agentId,
      agentTaskId,
      taskId,
      kind: "execution",
      brief,
      provider: binding.provider,
      model: binding.model,
      systemPrompt: agent.botConfig?.systemPrompt ?? undefined,
      currentWorkspaceProjectId: projectId,
    });

    return c.json({ id: agentTaskId }, 201);
  }),
);

// Open a direct-chat session with this agent. If the agent already has
// an open agent-chat (anything except status="failed", which is what
// /tasks/:agentTaskId/stop sets when the user explicitly ends the
// chat), reuse it — sidebar clicks should resume the live conversation,
// not pile up new rows. Otherwise create a fresh agent_task of kind
// "agent-chat" and prime the per-task LiaoranTaskAgent DO with the
// agent's provider/model/system prompt. The DO's startChat skips the
// auto-saveMessages, so turn 1 only fires once the user types into the
// chat composer.
agentsRouter.post("/:agentId/chats", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const agentId = c.req.param("agentId");
    const agent = await agentService.getAgent(db, agentId);
    if (!agent) return c.json({ error: "Agent not found" }, 404);
    const binding = resolveDispatchBinding(c.env, agent.botConfig);
    if (!binding) {
      return c.json(
        {
          error: `Agent ${agent.name} has no provider/model bound. Configure it in Settings before starting a chat.`,
          code: "unbound_agent",
        },
        400,
      );
    }

    const existing = await agentTaskService.findOpenChatForAgent(db, agentId);
    if (existing) {
      return c.json(
        {
          agentTaskId: existing.id,
          agentId,
          agentName: agent.name,
          reused: true,
        },
        200,
      );
    }

    const row = await agentTaskService.createAgentTask(db, {
      agentId,
      taskId: null,
      kind: "agent-chat",
    });
    if (!row) return c.json({ error: "Failed to create chat" }, 500);
    // Chats start in the between-turns state (no agent activity yet,
    // waiting for the user's first message) rather than the default
    // "pending" — pending implies queued for execution, which a chat
    // isn't.
    await agentTaskService.markAgentTaskDiscussing(db, row.id);

    const stub = await getAgentByName(c.env.LiaoranTaskAgent, row.id);
    await stub.startChat({
      userId: user.id,
      agentId,
      agentTaskId: row.id,
      taskId: null,
      kind: "agent-chat",
      provider: binding.provider,
      model: binding.model,
      systemPrompt: agent.botConfig?.systemPrompt ?? undefined,
    });

    return c.json(
      { agentTaskId: row.id, agentId, agentName: agent.name, reused: false },
      201,
    );
  }),
);

// User explicitly ends an agent-chat session. Marks the row completed
// + completed_at=now() so findOpenChatForAgent stops returning it; the
// next sidebar click will create a fresh chat row instead of reopening
// this one. Limited to kind="agent-chat" — non-chat runs use /stop.
agentsRouter.post("/tasks/:agentTaskId/end-chat", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const agentTaskId = c.req.param("agentTaskId");
    const row = await agentTaskService.getAgentTask(db, agentTaskId);
    if (!row) return c.json({ error: "Agent task not found" }, 404);
    if (row.kind !== "agent-chat") {
      return c.json(
        { error: "end-chat is only valid for agent-chat runs" },
        400,
      );
    }
    if (row.completedAt) return c.json({ ok: true, alreadyClosed: true });

    await agentTaskService.completeAgentTask(db, agentTaskId, {
      summary: row.summary ?? undefined,
    });
    // Arm the DO's self-destruct timer — chat-ended is the chat's only
    // terminal transition the DO doesn't observe directly. waitUntil so
    // the route returns before the RPC settles; the alarm itself fires
    // GC_TTL_MS later, plenty of slack for chat-again to cancel it.
    const stub = await getAgentByName(c.env.LiaoranTaskAgent, agentTaskId);
    c.executionCtx.waitUntil(stub.scheduleGc());
    c.executionCtx.waitUntil(
      broadcastToUser(c.env.UserRoom, user.id, {
        type: "agent.chat-ended",
        agentId: row.agentId,
        agentTaskId,
      }),
    );
    return c.json({ ok: true });
  }),
);

// Stop a running (or pending) agent task. Two steps:
//   1. RPC into the LiaoranTaskAgent DO and abort the in-flight
//      Think inference. Without this, the DB flip below is cosmetic
//      — the model fetch keeps streaming and tool calls keep firing
//      until the natural turn end.
//   2. Flip the D1 status so the UI badge stops lying.
//
// agent-chat is the exception: "stop" on a chat means "interrupt
// the agent's current reply" — it does NOT end the conversation.
// Park the row back in `discussion` so the user can keep typing
// follow-ups. The chat is closed only via /tasks/:id/end-chat
// (the explicit "End chat" button), which sets status=completed +
// completed_at=now.
agentsRouter.post("/tasks/:agentTaskId/stop", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const agentTaskId = c.req.param("agentTaskId");
    const agentTask = await agentTaskService.getAgentTask(db, agentTaskId);
    if (!agentTask) return c.json({ error: "Agent task not found" }, 404);

    // Abort first so a long tool chain doesn't keep firing while we
    // race to flip D1. The DO's onChatResponse picks the abort up
    // and schedules the GC alarm; we own the status flip below.
    const stub = await getAgentByName(c.env.LiaoranTaskAgent, agentTaskId);
    await stub.abort();

    if (agentTask.kind === "agent-chat") {
      await agentTaskService.markAgentTaskDiscussing(db, agentTaskId);
    } else if (agentTask.taskId) {
      await abortActiveTasksForTask(db, {
        taskId: agentTask.taskId,
        error: "stopped by user",
      });
    } else {
      await agentTaskService.failAgentTask(
        db,
        agentTaskId,
        "stopped by user",
      );
    }

    return c.json({ ok: true });
  }),
);

// Manual delete of a single agent_task. Hard-removes the D1 row and
// wipes the per-task DO (sqlite + R2 spill). Restricted to terminal
// states (completed / failed) to avoid yanking a DO out from under an
// in-flight inference; for live runs the user must Stop or End chat
// first. Soft references (comments.agent_task_id, clarify
// notifications) are left in place — they snapshot history.
agentsRouter.delete("/tasks/:agentTaskId", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const agentTaskId = c.req.param("agentTaskId");
    const row = await agentTaskService.getAgentTask(db, agentTaskId);
    if (!row) return c.json({ error: "Agent task not found" }, 404);

    if (row.status !== "completed" && row.status !== "failed") {
      return c.json(
        {
          error:
            "Run is still active. Stop the run or end the chat before deleting.",
          code: "run_active",
          status: row.status,
        },
        409,
      );
    }

    // Wipe the DO before the D1 delete so a failure here doesn't leave
    // a tombstoned DO without an index entry. wipe is best-effort and
    // idempotent — it's also what the alarm GC and cascade purges call.
    const stub = await getAgentByName(c.env.LiaoranTaskAgent, agentTaskId);
    await stub.wipe();

    const ok = await agentTaskService.deleteAgentTask(db, agentTaskId);
    if (!ok) return c.json({ error: "Agent task not found" }, 404);

    c.executionCtx.waitUntil(
      broadcastToUser(c.env.UserRoom, user.id, {
        type: "agent.task-deleted",
        agentId: row.agentId,
        agentTaskId,
        taskId: row.taskId,
      }),
    );

    return c.json({ ok: true });
  }),
);

// /tasks/:id/transcript was removed alongside the run-driver — Think
// persists messages in the LiaoranTaskAgent DO sqlite and apps/web's
// useAgentTaskChat reads them directly over the WebSocket.
