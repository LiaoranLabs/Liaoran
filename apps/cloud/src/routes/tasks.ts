import type { Sandbox } from "@cloudflare/sandbox";
import { zValidator } from "@hono/zod-validator";
import {
  CreateTaskInput,
  QuickCaptureInput,
  TaskQueryInput,
  UpdateTaskInput,
} from "@liaoran/shared";
import { Hono } from "hono";
import { broadcastToUser } from "../lib/broadcast";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as agentService from "../services/agent";
import * as liaoranService from "../services/liaoran";
import * as taskService from "../services/task";
import * as taskWorkflowService from "../services/task-workflow";

type TasksEnv = RouteEnv & {
  Sandbox: DurableObjectNamespace<Sandbox>;
  liaoran_artifacts: R2Bucket;
  LIAORAN_AGENT: DurableObjectNamespace<
    import("../liaoran-agent").LiaoranAgent
  >;
};

export const tasksRouter = new Hono<{ Bindings: TasksEnv }>();

tasksRouter.get("/", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const status = c.req.query("status") ?? undefined;
    const projectId = c.req.query("projectId") ?? undefined;
    const assigneeId = c.req.query("assigneeId") ?? undefined;
    const kindQuery = c.req.query("kind");
    const kind: "user" | "all" = kindQuery === "all" ? "all" : "user";
    const includeArchived =
      status === "archived" || c.req.query("includeArchived") === "true";
    const rows = await taskService.listTasks(db, {
      status,
      projectId,
      assigneeId,
      includeArchived,
      kind,
    });
    return c.json(rows);
  }),
);

tasksRouter.post("/capture", zValidator("json", QuickCaptureInput), (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const input = c.req.valid("json");
    const row = await taskService.quickCapture(db, { raw: input.raw });
    return c.json(row, 201);
  }),
);

tasksRouter.post("/query", zValidator("json", TaskQueryInput), (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const input = c.req.valid("json");
    const result = await taskService.queryTasks(db, input);
    return c.json(result);
  }),
);

tasksRouter.post("/", zValidator("json", CreateTaskInput), (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const input = c.req.valid("json");
    const row = await taskService.createTask(db, {
      title: input.title,
      status: input.status,
      description: input.description ?? null,
      priority: input.priority ?? null,
      energyLevel: input.energyLevel ?? null,
      dueDate: input.dueDate ?? null,
      startDate: input.startDate ?? null,
      reviewAt: input.reviewAt ?? null,
      contexts: input.contexts,
      recurrence: input.recurrence,
      attachments: input.attachments,
      checklist: input.checklist,
      projectId: input.projectId ?? null,
      sectionId: input.sectionId ?? null,
      parentTaskId: input.parentTaskId ?? null,
      assigneeId: input.assigneeId ?? null,
    });
    if (row) {
      await broadcastToUser(c.env.UserRoom, user.id, {
        type: "task.updated",
        task: row,
      });
    }
    return c.json(row, 201);
  }),
);

tasksRouter.get("/:taskId", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const row = await taskService.getTask(db, c.req.param("taskId"));
    if (!row) return c.json({ error: "Not found" }, 404);
    return c.json(row);
  }),
);

tasksRouter.patch("/:taskId", zValidator("json", UpdateTaskInput), (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const input = c.req.valid("json");
    const row = await taskService.updateTask(db, c.req.param("taskId"), input);
    if (!row) return c.json({ error: "Not found" }, 404);
    await broadcastToUser(c.env.UserRoom, user.id, {
      type: "task.updated",
      task: row,
    });
    return c.json(row);
  }),
);

// Mark a task's Liaoran activity as reviewed. Updates the row's
// liaoranReviewedAt and broadcasts so the inbox + dialog refresh.
tasksRouter.post("/:taskId/ack-review", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const taskId = c.req.param("taskId");
    const row = await liaoranService.ackLiaoranReview(db, taskId);
    if (!row) return c.json({ error: "Not found" }, 404);
    await broadcastToUser(c.env.UserRoom, user.id, {
      type: "task.updated",
      task: row,
    });
    return c.json({ ok: true });
  }),
);

// Ask the user's Liaoran agent to triage this task's GTD fields. The
// run is a `gtd-task-triage` agent_task pointed at the original task —
// no internal task row is created and the original's assigneeId stays
// untouched. Mirrors apps/server's POST /tasks/:taskId/ask-ai.
//
// The GTD tool surface (task_view / task_update / task_comment / etc.)
// is wired up in lib/agent-tools and exposed through buildAgentTools in
// lib/run-driver, so the triage run can mutate fields and post comments
// directly. broadcasts via ctx.broadcast keep apps/web's UI in sync.
tasksRouter.post("/:taskId/ask-ai", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const taskId = c.req.param("taskId");
    const task = await taskService.getTask(db, taskId);
    if (!task) return c.json({ error: "Task not found" }, 404);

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

    const result = await taskWorkflowService.queueLiaoranRun(db, {
      kind: "gtd-task-triage",
      targetTaskId: taskId,
      agentId: liaoran.id,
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

    const stub = c.env.LIAORAN_AGENT.get(
      c.env.LIAORAN_AGENT.idFromName(`${user.id}:${liaoran.id}`),
    );
    await stub.fetch(
      new Request("https://internal/start", {
        method: "POST",
        body: JSON.stringify({
          userId: user.id,
          agentId: liaoran.id,
          agentTaskId: result.taskId,
          prompt: `Triage task ${taskId}.`,
          model: liaoran.botConfig.model,
          systemPrompt: liaoran.botConfig.systemPrompt,
        }),
      }),
    );

    return c.json(
      {
        taskId,
        agentTaskId: result.taskId,
        liaoranId: liaoran.id,
        liaoranName: liaoran.name,
      },
      201,
    );
  }),
);

// List Liaoran runs launched against this task (kind="gtd-task-triage").
tasksRouter.get("/:taskId/liaoran-runs", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const taskId = c.req.param("taskId");
    const rows = await liaoranService.listLiaoranRunsForTask(db, taskId);
    return c.json(rows);
  }),
);

tasksRouter.delete("/:taskId", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const taskId = c.req.param("taskId");
    const result = await taskService.deleteTask(db, taskId);
    if (!result) return c.json({ error: "Not found" }, 404);
    await broadcastToUser(c.env.UserRoom, user.id, {
      type: "task.updated",
      task: { id: taskId, ...result },
    });
    return c.json({ ok: true, ...result });
  }),
);
