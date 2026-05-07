import type { Sandbox } from "@cloudflare/sandbox";
import { and, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import * as schema from "../db/user/schema";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as agentService from "../services/agent";
import * as agentTaskService from "../services/agent-task";
import * as liaoranService from "../services/liaoran";
import * as sampleInboxService from "../services/sample-inbox";

type InboxEnv = RouteEnv & {
  Sandbox: DurableObjectNamespace<Sandbox>;
  liaoran_artifacts: R2Bucket;
  LIAORAN_AGENT: DurableObjectNamespace<
    import("../liaoran-agent").LiaoranAgent
  >;
};

export const inboxExtraRouter = new Hono<{ Bindings: InboxEnv }>();

// GET /inbox/liaoran-runs — latest gtd-inbox run summary (or null).
inboxExtraRouter.get("/liaoran-runs", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const run = await liaoranService.getLastLiaoranRunByKind(db, "gtd-inbox");
    return c.json(run ?? null);
  }),
);

// POST /inbox/process — dispatch a taskless Liaoran inbox-triage run.
// Concurrency-guarded: 409 if another gtd-inbox is pending or running.
// Requires the user to have an agent with botConfig.persona === "liaoran"
// and provider+model bound. Run-driver hardcodes the Ollama base URL to
// host.docker.internal, so the local dev sandbox reaches the host's
// Ollama regardless of what's stored in botConfig.ollamaBaseUrl.
//
// The GTD tool surface (tasks_list / task_view / task_update / etc.)
// is wired up in lib/agent-tools and surfaced through buildAgentTools
// in lib/run-driver, so the dispatched run can triage tasks directly.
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
      "No Liaoran agent configured. In Settings → Agents, click 'Add agent' and pick the Liaoran preset.";

    const liaoranAgents = await agentService.listAgents(db, {
      persona: "liaoran",
    });
    const liaoran = liaoranAgents[0];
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

    const agentTask = await agentTaskService.createAgentTask(db, {
      agentId: liaoran.id,
      taskId: null,
      kind: "gtd-inbox",
    });
    if (!agentTask) {
      return c.json({ error: "createAgentTask: insert returned no row" }, 500);
    }

    const stub = c.env.LIAORAN_AGENT.get(
      c.env.LIAORAN_AGENT.idFromName(`${user.id}:${liaoran.id}`),
    );
    await stub.fetch(
      new Request("https://internal/start", {
        method: "POST",
        body: JSON.stringify({
          userId: user.id,
          agentId: liaoran.id,
          agentTaskId: agentTask.id,
          prompt: "Triage my inbox now.",
          model: liaoran.botConfig.model,
          systemPrompt: liaoran.botConfig.systemPrompt,
        }),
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
  withAuthedUserDb(c, async (_user, db) => {
    const result = await sampleInboxService.seedSampleInbox(db);
    return c.json(result, 201);
  }),
);

inboxExtraRouter.post("/sample/clear", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const result = await sampleInboxService.clearSampleInbox(db);
    return c.json(result);
  }),
);

inboxExtraRouter.get("/sample/exists", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    return c.json({ exists: await sampleInboxService.hasSampleTasks(db) });
  }),
);
