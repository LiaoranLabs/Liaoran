import { getAgentByName } from "agents";
import { Hono } from "hono";
import type { LiaoranTaskAgent } from "../agent/liaoran-task-agent";
import { broadcastToUser } from "../lib/broadcast";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as agentService from "../services/agent";
import * as agentTaskService from "../services/agent-task";
import * as clarifyService from "../services/clarify";

type ReviewEnv = RouteEnv & {
  LiaoranTaskAgent: DurableObjectNamespace<LiaoranTaskAgent>;
};

export const reviewRouter = new Hono<{ Bindings: ReviewEnv }>();

const NO_LIAORAN_MESSAGE =
  "No Liaoran agent configured. In Settings → Agents, click 'Add agent' and pick the Liaoran preset.";

// Mounted at /api/review.
// apps/web hits:
//   POST /review/process    → enqueue + dispatch a gtd-review run
//   GET  /review/last-clarify → latest gtd-review Clarify summary or null
//
// Single-flight semantics from apps/server are preserved: if a
// pending/running task already exists for the Liaoran agent, we
// return 409 with the in-flight id.
reviewRouter.post("/process", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const agents = await agentService.listAgents(db, { persona: "liaoran" });
    const liaoran = agents[0];
    if (!liaoran) {
      return c.json({ error: NO_LIAORAN_MESSAGE, code: "no_liaoran" }, 404);
    }

    if (!liaoran.botConfig?.provider || !liaoran.botConfig?.model) {
      return c.json(
        {
          error: `Your Liaoran agent (${liaoran.name}) has no provider/model bound. Open it in Settings to configure.`,
          code: "unbound_liaoran",
        },
        400,
      );
    }

    // Single-flight: any pending/running task on this agent blocks.
    const pendingOrRunning = await agentTaskService.listAgentTasks(db, {
      agentId: liaoran.id,
    });
    const blocking = pendingOrRunning.find(
      (r: { status: string }) =>
        r.status === "pending" || r.status === "running",
    );
    if (blocking) {
      return c.json({ agentTaskId: blocking.id }, 409);
    }

    const created = await agentTaskService.createAgentTask(db, {
      agentId: liaoran.id,
      kind: "gtd-review",
      taskId: null,
    });
    if (!created) {
      return c.json({ error: "createAgentTask: insert returned no row" }, 500);
    }

    const stub = await getAgentByName(c.env.LiaoranTaskAgent, created.id);
    await stub.startTask({
      userId: user.id,
      agentId: liaoran.id,
      agentTaskId: created.id,
      taskId: null,
      kind: "gtd-review",
      brief: "Run my weekly review now.",
      provider: liaoran.botConfig.provider,
      model: liaoran.botConfig.model,
      systemPrompt: liaoran.botConfig.systemPrompt ?? undefined,
    });

    await broadcastToUser(c.env.UserRoom, user.id, {
      type: "agent.started",
      agentId: liaoran.id,
      agentTaskId: created.id,
      taskId: null,
    });

    return c.json(
      {
        agentTaskId: created.id,
        liaoranId: liaoran.id,
        liaoranName: liaoran.name,
      },
      201,
    );
  }),
);

reviewRouter.get("/last-clarify", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const run = await clarifyService.getLastClarifyByKind(db, "gtd-review");
    return c.json(run ?? null);
  }),
);
