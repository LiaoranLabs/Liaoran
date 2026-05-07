import type { Sandbox } from "@cloudflare/sandbox";
import { zValidator } from "@hono/zod-validator";
import { CreateAgentInput, RunAgentInput, UpdateAgentInput } from "@liaoran/shared";
import { Hono } from "hono";
import { z } from "zod";
import { broadcastToUser } from "../lib/broadcast";
import { DEFAULT_PERSONAS } from "../lib/personas";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as agentService from "../services/agent";
import * as agentTaskService from "../services/agent-task";
import * as commentService from "../services/comment";
import * as logService from "../services/log";
import {
  abortActiveTasksForTask,
  queueAgentTaskForTask,
  requeueAgentTaskForChat,
} from "../services/task-workflow";
import * as transcriptService from "../services/transcript";

// Agent run-trigger endpoints (/:agentId/run, /tasks/:agentTaskId/{stop,
// chat-again,transcript}) need the Sandbox DO, the AgentRun DO, and the
// R2 artifacts bucket alongside the per-user DB that withAuthedUserDb
// already wires up.
type AgentsEnv = RouteEnv & {
  Sandbox: DurableObjectNamespace<Sandbox>;
  liaoran_artifacts: R2Bucket;
  LIAORAN_AGENT: DurableObjectNamespace<
    import("../liaoran-agent").LiaoranAgent
  >;
};

export const agentsRouter = new Hono<{ Bindings: AgentsEnv }>();

const ChatAgainInput = z.object({ text: z.string().min(1).max(10_000) });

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
  withAuthedUserDb(c, async (_user, db) => {
    const row = await agentTaskService.getAgentTask(
      db,
      c.req.param("agentTaskId"),
    );
    if (!row) return c.json({ error: "Not found" }, 404);
    return c.json(row);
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

// ── Run triggers ─────────────────────────────────────────
//
// Cloud equivalents of apps/server's /agents/:id/run and
// /agents/tasks/:taskId/{stop,chat-again,transcript}. The server runs
// agents in-process via runner.js; cloud dispatches into the AgentRun
// Durable Object — same pattern as routes/runs.ts.

// Trigger agent on a task. Server's flow: load agent → verify
// provider+model bound → check task exists/assigned → queueAgentTaskForTask
// → dispatch via waitUntil. Cloud mirrors that, but defers the
// assignee/status checks to queueAgentTaskForTask (which already runs
// the same `assignee_mismatch`/`task_not_ready` validation).
agentsRouter.post("/:agentId/run", zValidator("json", RunAgentInput), (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const agentId = c.req.param("agentId");
    const input = c.req.valid("json");

    const agent = await agentService.getAgent(db, agentId);
    if (!agent) return c.json({ error: "Agent not found" }, 404);

    const botConfig = agent.botConfig ?? {};
    if (!botConfig.provider || !botConfig.model) {
      return c.json(
        {
          error:
            "Agent has no provider or model configured. Bind one in Settings.",
        },
        400,
      );
    }

    const queued = await queueAgentTaskForTask(db, {
      taskId: input.taskId,
      agentId,
    });
    if (!queued.ok) {
      const status =
        queued.reason === "task_not_found" ||
        queued.reason === "agent_not_found"
          ? 404
          : 400;
      return c.json({ error: queued.message, reason: queued.reason }, status);
    }

    const agentTaskId = queued.taskId;
    // RunAgentInput today is just { taskId }, but apps/web sometimes
    // sends a prompt/text alongside it. Read those off the raw body to
    // honor them without widening the shared schema.
    const rawBody = (input as Record<string, unknown>) ?? {};
    const prompt =
      typeof rawBody.prompt === "string"
        ? rawBody.prompt
        : typeof rawBody.text === "string"
          ? rawBody.text
          : "Continue.";

    const stub = c.env.LIAORAN_AGENT.get(
      c.env.LIAORAN_AGENT.idFromName(`${user.id}:${agentId}`),
    );
    await stub.fetch(
      new Request("https://internal/start", {
        method: "POST",
        body: JSON.stringify({
          userId: user.id,
          agentId,
          agentTaskId,
          prompt,
          model: botConfig.model,
          systemPrompt: botConfig.systemPrompt,
        }),
      }),
    );

    return c.json({ agentTaskId, status: "pending" }, 202);
  }),
);

// Stop a running (or pending) agent task. D1 stays the source of truth
// for status — we mark the row failed first. Then the AgentRun DO's
// /cancel handler sets the cancelRequested flag (read by the inner loop
// in B.2) and best-effort kills the sandbox processes for this run.
agentsRouter.post("/tasks/:agentTaskId/stop", (c) =>
  withAuthedUserDb(c, async (user, db) => {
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

    // Hand cancellation to the per-agent DO. It owns the sandbox kill
    // and the cancelRequested flag; the inner executeRun loop will read
    // the flag in B.2.x. The DO swallows sandbox/teardown errors itself,
    // so this fetch always resolves with 200.
    try {
      const stub = c.env.LIAORAN_AGENT.get(
        c.env.LIAORAN_AGENT.idFromName(`${user.id}:${agentTask.agentId}`),
      );
      await stub.fetch(
        new Request("https://internal/cancel", { method: "POST" }),
      );
    } catch {
      // DO unreachable / teardown raced; the row is already marked
      // failed, so the user-visible state is correct either way.
    }

    return c.json({ ok: true });
  }),
);

// Continue a previous task-backed activity in-place. Same shape as
// runs.ts /api/runs (resumeFromTaskId) but routed via the server's
// /agents/tasks/:taskId/chat-again path for apps/web compat.
agentsRouter.post(
  "/tasks/:agentTaskId/chat-again",
  zValidator("json", ChatAgainInput),
  (c) =>
    withAuthedUserDb(c, async (user, db) => {
      const agentTaskId = c.req.param("agentTaskId");
      const { text: rawText } = c.req.valid("json");
      const text = rawText.trim();

      const priorRun = await agentTaskService.getAgentTask(db, agentTaskId);
      if (!priorRun) return c.json({ error: "Agent task not found" }, 404);
      if (priorRun.status === "pending" || priorRun.status === "running") {
        return c.json(
          {
            error:
              "This activity is still active. Use the live input instead.",
          },
          409,
        );
      }
      if (!priorRun.taskId) {
        return c.json(
          {
            error:
              "This activity is not attached to a task, so it cannot be continued as chat.",
          },
          400,
        );
      }

      const agent = await agentService.getAgent(db, priorRun.agentId);
      if (!agent) return c.json({ error: "Agent not found" }, 404);
      const botConfig = agent.botConfig ?? {};
      if (!botConfig.provider || !botConfig.model) {
        return c.json(
          {
            error:
              "Agent has no provider or model configured. Bind one in Settings.",
          },
          400,
        );
      }

      const comment = await commentService.createComment(db, {
        taskId: priorRun.taskId,
        userId: user.id,
        text,
        agentTaskId: priorRun.id,
      });
      await commentService.logCommentAction(
        db,
        priorRun.taskId,
        user.id,
        comment.id,
      );
      const [commentWithAuthor] = await commentService.addAuthorsToComments(
        db,
        [comment],
        user,
      );
      await broadcastToUser(c.env.UserRoom, user.id, {
        type: "comment.created",
        comment: commentWithAuthor,
      });

      const queued = await requeueAgentTaskForChat(db, {
        agentTaskId,
        triggerCommentId: comment.id,
      });
      if (!queued.ok) {
        const status =
          queued.reason === "task_not_found" ||
          queued.reason === "agent_not_found"
            ? 404
            : 400;
        return c.json(
          { error: queued.message, reason: queued.reason },
          status,
        );
      }

      const newId = queued.taskId;

      const resumeMessages = await transcriptService.readTranscript(
        c.env.liaoran_artifacts,
        user.id,
        agentTaskId,
      );

      const stub = c.env.LIAORAN_AGENT.get(
        c.env.LIAORAN_AGENT.idFromName(`${user.id}:${priorRun.agentId}`),
      );
      await stub.fetch(
        new Request("https://internal/start", {
          method: "POST",
          body: JSON.stringify({
            userId: user.id,
            agentId: priorRun.agentId,
            agentTaskId: newId,
            prompt: text,
            model: botConfig.model,
            systemPrompt: botConfig.systemPrompt,
            resumeMessages,
          }),
        }),
      );

      return c.json(
        {
          taskId: priorRun.taskId,
          agentTaskId: newId,
          comment,
        },
        201,
      );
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
