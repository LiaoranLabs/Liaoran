import { zValidator } from "@hono/zod-validator";
import { CreateAgentInput, UpdateAgentInput } from "@liaoran/shared";
import { Hono } from "hono";
import { broadcastToUser } from "../lib/broadcast";
import { DEFAULT_PERSONAS } from "../lib/personas";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as agentService from "../services/agent";
import * as agentTaskService from "../services/agent-task";

export const agentsRouter = new Hono<{ Bindings: RouteEnv }>();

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
  withAuthedUserDb(c, async (_user, db) => {
    const taskId = c.req.query("taskId") ?? undefined;
    const agentId = c.req.query("agentId") ?? undefined;
    const status = c.req.query("status") ?? undefined;
    const rows = await agentTaskService.listAgentTasks(db, {
      taskId,
      agentId,
      status,
    });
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
