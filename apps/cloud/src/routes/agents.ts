import { zValidator } from "@hono/zod-validator";
import { CreateAgentInput, UpdateAgentInput } from "@liaoran/shared";
import { Hono } from "hono";
import { broadcastToUser } from "../lib/broadcast";
import { DEFAULT_PERSONAS } from "../lib/personas";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as agentService from "../services/agent";
import * as agentTaskService from "../services/agent-task";
import * as logService from "../services/log";
import { abortActiveTasksForTask } from "../services/task-workflow";
import * as transcriptService from "../services/transcript";

// Agent task read endpoints need the R2 artifacts bucket for transcript
// + log lookups alongside the per-user DB that withAuthedUserDb wires up.
type AgentsEnv = RouteEnv & {
  liaoran_artifacts: R2Bucket;
};

export const agentsRouter = new Hono<{ Bindings: AgentsEnv }>();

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
    const rows = await agentService.listTasksForAgentIds(
      db,
      accessibleIds,
      status,
    );
    return c.json(rows);
  }),
);

agentsRouter.get("/tasks/:agentTaskId", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const agentTaskId = c.req.param("agentTaskId");
    const row = await agentTaskService.getAgentTask(db, agentTaskId);
    if (!row) return c.json({ error: "Not found" }, 404);
    const [agent, logs] = await Promise.all([
      agentService.getAgent(db, row.agentId),
      logService.readLogs(c.env.liaoran_artifacts, user.id, agentTaskId),
    ]);
    return c.json({
      ...row,
      agentName: agent?.name ?? null,
      logs,
    });
  }),
);

// ── Agent CRUD ──

agentsRouter.get("/", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const rows = await agentService.listAgents(db);
    return c.json(rows);
  }),
);

agentsRouter.post("/", zValidator("json", CreateAgentInput), (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const input = c.req.valid("json");
    const persona = DEFAULT_PERSONAS[input.persona];
    const systemPrompt = input.systemPrompt ?? persona?.systemPrompt ?? "";
    // Persona resolver returns []; honor whatever the caller passed.
    const tools = input.tools ?? persona?.tools ?? [];

    const agent = await agentService.createAgent(db, {
      name: input.name,
      persona: input.persona,
      systemPrompt,
      tools,
      ...(input.provider ? { provider: input.provider } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.ollamaBaseUrl ? { ollamaBaseUrl: input.ollamaBaseUrl } : {}),
      ...(input.thinkingLevel ? { thinkingLevel: input.thinkingLevel } : {}),
    });

    await broadcastToUser(c.env.UserRoom, user.id, {
      type: "agent.created",
      agent,
    });

    return c.json(agent, 201);
  }),
);

agentsRouter.get("/:id", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const agent = await agentService.getAgent(db, c.req.param("id"));
    if (!agent) return c.json({ error: "Not found" }, 404);
    return c.json(agent);
  }),
);

agentsRouter.patch("/:id", zValidator("json", UpdateAgentInput), (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const id = c.req.param("id");
    const input = c.req.valid("json");
    const agent = await agentService.updateAgent(db, id, input);
    if (!agent) return c.json({ error: "Not found" }, 404);

    await broadcastToUser(c.env.UserRoom, user.id, {
      type: "agent.updated",
      agent,
    });

    return c.json(agent);
  }),
);

agentsRouter.delete("/:id", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const id = c.req.param("id");
    const ok = await agentService.deleteAgent(db, id);
    if (!ok) return c.json({ error: "Not found" }, 404);

    await broadcastToUser(c.env.UserRoom, user.id, {
      type: "agent.deleted",
      agentId: id,
    });

    return c.json({ ok: true });
  }),
);

// ── Run controls ─────────────────────────────────────────
//
// Run triggers (POST /:agentId/run, POST /tasks/:id/chat-again) were
// removed alongside the LiaoranAgent DO and run-driver. Dispatch is
// rewritten in a follow-up. /tasks/:id/stop and /tasks/:id/transcript
// remain as DB/R2-only operations.

// Mark a running (or pending) agent task as failed. Pure DB; no DO call
// since runs no longer have an in-flight loop to cancel.
agentsRouter.post("/tasks/:agentTaskId/stop", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const agentTaskId = c.req.param("agentTaskId");
    const agentTask = await agentTaskService.getAgentTask(db, agentTaskId);
    if (!agentTask) return c.json({ error: "Agent task not found" }, 404);

    if (agentTask.taskId) {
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

// Read transcript + logs for an agent task. Duplicates the
// /api/runs/:agentTaskId GET shape under the agents path so apps/web's
// existing /agents/tasks/:taskId/transcript callers keep working.
agentsRouter.get("/tasks/:agentTaskId/transcript", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const agentTaskId = c.req.param("agentTaskId");
    const agentTask = await agentTaskService.getAgentTask(db, agentTaskId);
    if (!agentTask) return c.json({ error: "Agent task not found" }, 404);

    const transcript = await transcriptService.readTranscriptEntries(
      c.env.liaoran_artifacts,
      user.id,
      agentTaskId,
    );
    const logs = await logService.readLogs(
      c.env.liaoran_artifacts,
      user.id,
      agentTaskId,
    );

    return c.json({ agentTask, transcript, logs });
  }),
);
