import { getAgentByName } from "agents";
import { and, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import * as schema from "../db/user/schema";
import { resolveDispatchBinding } from "../lib/ai-providers";
import { responseLanguageFromHeaders } from "../lib/agent-language";
import { assertCanStartAi } from "../lib/billing/ai-usage";
import {
  BillingLimitError,
  billingLimitErrorToHttpResponse,
} from "../lib/billing/errors";
import { broadcastToUser } from "../lib/broadcast";
import { withAuthedUserDb } from "../lib/with-auth";
import * as agentService from "../services/agent";
import * as agentTaskService from "../services/agent-task";
import * as agentReviewService from "../services/agent-review";
import * as sampleInboxService from "../services/sample-inbox";

export const inboxExtraRouter = new Hono<{ Bindings: Env }>();

// GET /inbox/last-agent-run — latest gtd-inbox run summary (or null).
inboxExtraRouter.get("/last-agent-run", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const run = await agentReviewService.getLastAgentRunByKind(db, "gtd-inbox");
    return c.json(run ?? null);
  }),
);

// POST /inbox/process — dispatch a taskless Liaoran inbox-triage run.
// Concurrency-guarded: 409 if another gtd-inbox is pending or running.
// Requires the user to have an agent with botConfig.persona === "liaoran"
// and provider+model bound.
//
// The GTD tool surface (tasks_list / task_view / task_update / etc.)
// is wired up in lib/agent-tools and will be surfaced to the run loop
// once the new run-driver lands.
inboxExtraRouter.post("/process", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const inFlight = (await db
      .select({ id: schema.agentTasks.id })
      .from(schema.agentTasks)
      .where(
        and(
          eq(schema.agentTasks.kind, "gtd-inbox"),
          inArray(schema.agentTasks.status, ["pending", "running"]),
        ),
      )
      .limit(1)) as Array<{ id: string }>;
    if (inFlight.length > 0) {
      return c.json(
        {
          error: "An inbox triage run is already in progress.",
          code: "in_flight",
        },
        409,
      );
    }

    const NO_LIAORAN_MESSAGE =
      "No Liaoran agent configured. Open Agents, click 'Add agent', and pick the Liaoran preset.";

    const liaoranAgents = await agentService.listAgents(db, {
      persona: "liaoran",
    });
    const liaoran = liaoranAgents[0];
    if (!liaoran) {
      return c.json({ error: NO_LIAORAN_MESSAGE, code: "no_liaoran" }, 404);
    }
    const binding = resolveDispatchBinding(c.env, liaoran.botConfig);
    if (!binding) {
      return c.json(
        {
          error: `Your Liaoran agent (${liaoran.name}) has no provider/model bound. Open it in Settings to configure.`,
          code: "unbound_liaoran",
        },
        400,
      );
    }
    try {
      await assertCanStartAi(c.env, user.id, db);
    } catch (error) {
      if (error instanceof BillingLimitError) {
        const response = billingLimitErrorToHttpResponse(error);
        return c.json(response.body, response.status);
      }
      throw error;
    }

    const agentTask = await agentTaskService.createAgentTask(db, {
      agentId: liaoran.id,
      taskId: null,
      kind: "gtd-inbox",
    });
    if (!agentTask) {
      return c.json({ error: "createAgentTask: insert returned no row" }, 500);
    }

    const stub = await getAgentByName(c.env.LiaoranTaskAgent, agentTask.id);
    await stub.startTask({
      userId: user.id,
      agentId: liaoran.id,
      agentTaskId: agentTask.id,
      taskId: null,
      kind: "gtd-inbox",
      brief: "Triage my inbox now.",
      provider: binding.provider,
      model: binding.model,
      systemPrompt: liaoran.botConfig?.systemPrompt ?? undefined,
      responseLanguage: responseLanguageFromHeaders(c.req.raw.headers),
    });

    c.executionCtx.waitUntil(
      broadcastToUser(c.env.UserData, user.id, {
        type: "agent.started",
        agentId: liaoran.id,
        agentTaskId: agentTask.id,
        taskId: null,
      }),
    );

    return c.json(
      {
        agentTaskId: agentTask.id,
        liaoranId: liaoran.id,
        liaoranName: liaoran.name,
      },
      201,
    );
  }),
);

// ── Onboarding sample inbox (W2) ─────────────────────────
// Opt-in seed for the wedge-demo walkthrough. Clearable in one click
// once the user has seen the loop. Idempotent on both ends.

inboxExtraRouter.post("/sample/seed", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const result = await sampleInboxService.seedSampleInbox(
      db,
      c.env.UserData,
      user.id,
    );
    return c.json(result, 201);
  }),
);

inboxExtraRouter.post("/sample/clear", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const result = await sampleInboxService.clearSampleInbox(
      db,
      c.env.UserData,
      user.id,
    );
    return c.json(result);
  }),
);

inboxExtraRouter.get("/sample/exists", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    return c.json({ exists: await sampleInboxService.hasSampleTasks(db) });
  }),
);
