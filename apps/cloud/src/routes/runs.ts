import type { Sandbox } from "@cloudflare/sandbox";
import { Hono } from "hono";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as agentTaskService from "../services/agent-task";
import * as logService from "../services/log";
import * as transcriptService from "../services/transcript";

// Phase B.1 — async dispatch via the AgentRun Durable Object. POST
// creates the agent_task row, hands the run off to a per-run DO via
// /start, and returns 202 with the agentTaskId. The DO's alarm()
// handler runs the actual loop with its own compute budget, so multi-
// minute Ollama runs are no longer constrained by ctx.waitUntil's
// ~30s additional-Worker-lifetime cap. Client subscribes to
// GET /api/runs/:id/stream for live status, or polls GET /api/runs/:id.

type RunsEnv = RouteEnv & {
  Sandbox: DurableObjectNamespace<Sandbox>;
  liaoran_artifacts: R2Bucket;
  LIAORAN_AGENT: DurableObjectNamespace<
    import("../liaoran-agent").LiaoranAgent
  >;
};

export const runsRouter = new Hono<{ Bindings: RunsEnv }>();

runsRouter.post("/", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const body = await c.req
      .json<{
        agentId?: unknown;
        prompt?: unknown;
        model?: unknown;
        systemPrompt?: unknown;
        taskId?: unknown;
        kind?: unknown;
        resumeFromTaskId?: unknown;
        projectId?: unknown;
      }>()
      .catch(() => ({}) as Record<string, never>);

    if (typeof body.agentId !== "string" || typeof body.prompt !== "string") {
      return c.json(
        { error: "agentId (string) and prompt (string) required" },
        400,
      );
    }

    const resumeFromTaskId =
      typeof body.resumeFromTaskId === "string" ? body.resumeFromTaskId : null;
    let resumeMessages: unknown[] | undefined;
    if (resumeFromTaskId) {
      const prior = await agentTaskService.getAgentTask(db, resumeFromTaskId);
      if (!prior) {
        return c.json(
          { error: `resumeFromTaskId ${resumeFromTaskId} not found` },
          400,
        );
      }
      resumeMessages = await transcriptService.readTranscript(
        c.env.liaoran_artifacts,
        user.id,
        resumeFromTaskId,
      );
    }

    const agentTask = await agentTaskService.createAgentTask(db, {
      agentId: body.agentId,
      taskId: typeof body.taskId === "string" ? body.taskId : null,
      kind: typeof body.kind === "string" ? body.kind : "execution",
      resumeFromTaskId,
    });
    if (!agentTask) {
      return c.json({ error: "createAgentTask: insert returned no row" }, 500);
    }

    const stub = c.env.LIAORAN_AGENT.get(
      c.env.LIAORAN_AGENT.idFromName(`${user.id}:${body.agentId}`),
    );
    await stub.fetch(
      new Request("https://internal/start", {
        method: "POST",
        body: JSON.stringify({
          userId: user.id,
          agentId: body.agentId,
          agentTaskId: agentTask.id,
          prompt: body.prompt,
          model: typeof body.model === "string" ? body.model : undefined,
          systemPrompt:
            typeof body.systemPrompt === "string"
              ? body.systemPrompt
              : undefined,
          resumeMessages,
          projectId:
            typeof body.projectId === "string" ? body.projectId : undefined,
        }),
      }),
    );

    return c.json(
      { agentTaskId: agentTask.id, status: "pending" },
      202,
    );
  }),
);

runsRouter.get("/:agentTaskId", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const agentTaskId = c.req.param("agentTaskId");
    const row = await agentTaskService.getAgentTask(db, agentTaskId);
    if (!row) return c.json({ error: "Not found" }, 404);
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
    return c.json({ agentTask: row, transcript, logs });
  }),
);

// SSE poll-based status stream. Watches the agent_task row for status
// transitions and emits a frame each tick; closes when the run reaches
// a terminal state (completed | failed) and the persisted state
// (transcript + log) is available to read.
runsRouter.get("/:agentTaskId/stream", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const agentTaskId = c.req.param("agentTaskId");
    const initial = await agentTaskService.getAgentTask(db, agentTaskId);
    if (!initial) return c.json({ error: "Not found" }, 404);

    const r2 = c.env.liaoran_artifacts;
    const userId = user.id;
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const send = (frame: string) =>
          controller.enqueue(encoder.encode(frame));

        let last = initial;
        send(
          `data: ${JSON.stringify({ kind: "status", status: last.status })}\n\n`,
        );

        // Poll every 500ms up to ~5 minutes; fail-soft on stall.
        for (let i = 0; i < 600; i++) {
          if (last.status !== "running" && last.status !== "pending") break;
          await new Promise((r) => setTimeout(r, 500));
          const next = await agentTaskService.getAgentTask(db, agentTaskId);
          if (!next) break;
          if (next.status !== last.status) {
            send(
              `data: ${JSON.stringify({ kind: "status", status: next.status })}\n\n`,
            );
            last = next;
          }
        }

        const transcript = await transcriptService.readTranscriptEntries(
          r2,
          userId,
          agentTaskId,
        );
        const logs = await logService.readLogs(r2, userId, agentTaskId);
        send(
          `data: ${JSON.stringify({ kind: "result", agentTask: last, transcript, logs })}\n\n`,
        );
        send("event: done\ndata: {}\n\n");
        controller.close();
      },
    });

    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        "x-accel-buffering": "no",
      },
    });
  }),
);
