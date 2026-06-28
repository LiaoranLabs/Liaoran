import { getAgentByName } from "agents";
import { zValidator } from "@hono/zod-validator";
import {
  CreateTaskInput,
  QuickCaptureInput,
  TaskQueryInput,
  TaskStatus as TaskStatusSchema,
  type TaskStatus,
  UpdateTaskInput,
} from "@liaoran/shared";
import { Hono } from "hono";
import { resolveDispatchBinding } from "../lib/ai-providers";
import { responseLanguageFromHeaders } from "../lib/agent-language";
import { assertCanStartAi } from "../lib/billing/ai-usage";
import {
  asBillingLimitError,
  BillingLimitError,
  billingLimitErrorToHttpResponse,
} from "../lib/billing/errors";
import { assertCanCreateTask } from "../lib/billing/plan-features";
import { broadcastToUser } from "../lib/broadcast";
import { sanitizeUploadFilename } from "../lib/filename";
import {
  attachmentTargetMatches,
  buildTaskAttachmentUploadTarget,
  type TaskAttachmentUploadTarget,
} from "../lib/task-attachment-upload-target";
import {
  deleteTaskReminder,
  reconcileTaskReminder,
} from "../lib/task-reminder-sync";
import { withAuthedUserDb } from "../lib/with-auth";
import * as agentService from "../services/agent";
import * as clarifyService from "../services/clarify";
import * as projectWorkspaceService from "../services/project-workspace";
import * as taskService from "../services/task";
import * as taskWorkflowService from "../services/task-workflow";
import {
  AskAiInput,
  taskLiaoranStatusGate,
} from "./auto-liaoran";

export const tasksRouter = new Hono<{ Bindings: Env }>();

function assertTaskStatus(status: string): asserts status is TaskStatus {
  TaskStatusSchema.parse(status);
}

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
  withAuthedUserDb(c, async (user, db) => {
    const input = c.req.valid("json");
    try {
      await assertCanCreateTask({
        env: c.env,
        controlDb: c.env.liaoran_control,
        userId: user.id,
        db,
        candidateTaskId: input.id,
      });
    } catch (error) {
      if (error instanceof BillingLimitError) {
        const response = billingLimitErrorToHttpResponse(error);
        return c.json(response.body, response.status);
      }
      throw error;
    }
    const row = await taskService.quickCapture(db, { raw: input.raw, id: input.id });
    if (row) {
      c.executionCtx.waitUntil(
        broadcastToUser(c.env.UserOpLog, user.id, {
          type: "task.created",
          task: row,
        }),
      );
      c.executionCtx.waitUntil(
        reconcileTaskReminder(c.env.UserOpLog, user.id, row),
      );
    }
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
    try {
      await assertCanCreateTask({
        env: c.env,
        controlDb: c.env.liaoran_control,
        userId: user.id,
        db,
        candidateTaskId: input.id,
      });
    } catch (error) {
      if (error instanceof BillingLimitError) {
        const response = billingLimitErrorToHttpResponse(error);
        return c.json(response.body, response.status);
      }
      throw error;
    }
    const row = await taskService.createTask(db, {
      id: input.id,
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
      orderNums: input.orderNums ?? null,
      parentTaskId: input.parentTaskId ?? null,
      assigneeId: input.assigneeId ?? null,
    });
    if (row) {
      // `task.created` (not `task.updated`) — the WS receivers in
      // other tabs / clients haven't seen this row yet, and the
      // task.updated handler short-circuits the prefix invalidation
      // when its surgical patch can't find the row in cache.
      c.executionCtx.waitUntil(
        broadcastToUser(c.env.UserOpLog, user.id, {
          type: "task.created",
          task: row,
        }),
      );
      c.executionCtx.waitUntil(
        reconcileTaskReminder(c.env.UserOpLog, user.id, row),
      );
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
    c.executionCtx.waitUntil(
      broadcastToUser(c.env.UserOpLog, user.id, {
        type: "task.updated",
        task: row,
      }),
    );
    c.executionCtx.waitUntil(
      reconcileTaskReminder(c.env.UserOpLog, user.id, row),
    );
    return c.json(row);
  }),
);

// Manual upload — user picks files in the task detail dialog, server
// writes them to the task's project workspace when bound, otherwise
// to the user's workspace under /uploads/tasks/<taskId>/, then
// appends a "manual_upload" attachment row per file. Multipart body
// with the field name `files` (one or many).
tasksRouter.post("/:taskId/attachments", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const taskId = c.req.param("taskId");
    const task = await taskService.getTask(db, taskId);
    if (!task) return c.json({ error: "Not found" }, 404);

    // Hono's parseBody returns either a single value or an array per
    // field. `all: true` widens both cases to arrays so we don't have
    // to branch on shape.
    const body = await c.req.parseBody({ all: true });
    const raw = body.files;
    const candidates = Array.isArray(raw) ? raw : raw ? [raw] : [];
    const files = candidates.filter((v): v is File => v instanceof File);
    if (files.length === 0) {
      return c.json({ error: "No files in upload (expected field `files`)." }, 400);
    }

    const projectId = task.projectId ?? null;
    const projectWs = projectId
      ? await projectWorkspaceService.getDefaultWorkspace(db, projectId)
      : null;
    if (projectId && !projectWs) {
      return c.json(
        {
          error:
            "Task's project has no default workspace directory configured.",
        },
        400,
      );
    }
    const stub = await getAgentByName(c.env.UserWorkspace, user.id);

    const now = new Date().toISOString();
    const existing = Array.isArray(task.attachments)
      ? [...(task.attachments as Array<Record<string, unknown>>)]
      : [];

    function targetFor(safeName: string): TaskAttachmentUploadTarget {
      return buildTaskAttachmentUploadTarget({
        taskId,
        safeName,
        projectId,
        projectWorkspacePath: projectWs?.path ?? null,
      });
    }

    // Project tasks share `<project-dir>/uploads/`; projectless tasks
    // use `/uploads/tasks/<taskId>/` in the user's workspace. A same-
    // task re-upload overwrites in place (kept attachment id +
    // createdAt). A collision with another task picks a fresh suffix.
    async function pickUploadTarget(
      safeName: string,
    ): Promise<TaskAttachmentUploadTarget> {
      const base = targetFor(safeName);
      const sameTask = existing.findIndex((a) =>
        attachmentTargetMatches(a, base),
      );
      if (sameTask >= 0) return base;
      if (!(await stub.exists(base.storagePath))) return base;

      const dotIdx = safeName.lastIndexOf(".");
      const stem = dotIdx > 0 ? safeName.slice(0, dotIdx) : safeName;
      const ext = dotIdx > 0 ? safeName.slice(dotIdx) : "";
      for (let n = 1; n < 1000; n++) {
        const candidate = targetFor(`${stem}-${n}${ext}`);
        if (!(await stub.exists(candidate.storagePath))) return candidate;
      }
      return targetFor(`${stem}-${crypto.randomUUID().slice(0, 6)}${ext}`);
    }

    for (const file of files) {
      const safeName = sanitizeUploadFilename(file.name);
      const target = await pickUploadTarget(safeName);
      const displayTitle = file.name.replace(/^.*[\\/]/, "") || safeName;
      const bytes = new Uint8Array(await file.arrayBuffer());
      try {
        await stub.writeFileBytes(
          target.storagePath,
          bytes,
          file.type || undefined,
        );
      } catch (err) {
        const billingError = asBillingLimitError(err);
        if (billingError) {
          const response = billingLimitErrorToHttpResponse(billingError);
          return c.json(response.body, response.status);
        }
        throw err;
      }

      const dupIdx = existing.findIndex(
        (a) => attachmentTargetMatches(a, target),
      );
      const next = {
        id: (dupIdx >= 0 && typeof existing[dupIdx].id === "string"
          ? (existing[dupIdx].id as string)
          : crypto.randomUUID()),
        kind: "file" as const,
        title: displayTitle,
        uri: target.uri,
        mimeType: file.type || undefined,
        size: file.size,
        projectId: target.projectId,
        path: target.path,
        source: "manual_upload" as const,
        // Provenance — no agent involved.
        agentId: undefined,
        agentTaskId: undefined,
        agentName: undefined,
        createdAt:
          dupIdx >= 0 && typeof existing[dupIdx].createdAt === "string"
            ? (existing[dupIdx].createdAt as string)
            : now,
        updatedAt: now,
      };
      if (dupIdx >= 0) existing[dupIdx] = next;
      else existing.push(next);
    }

    const updated = await taskService.updateTask(db, taskId, {
      attachments: existing,
    });
    if (!updated) return c.json({ error: "Not found" }, 404);

    c.executionCtx.waitUntil(
      broadcastToUser(c.env.UserOpLog, user.id, {
        type: "task.updated",
        task: updated,
      }),
    );
    return c.json(updated);
  }),
);

// Remove an attachment from the task row. This intentionally detaches
// the task chip only; the workspace file is left in place because
// agent-written and manually uploaded files may still be useful from
// the project/workspace file browser or another task.
tasksRouter.delete("/:taskId/attachments/:attachmentId", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const taskId = c.req.param("taskId");
    const attachmentId = c.req.param("attachmentId");
    const task = await taskService.getTask(db, taskId);
    if (!task) return c.json({ error: "Not found" }, 404);

    const existing = Array.isArray(task.attachments)
      ? (task.attachments as Array<Record<string, unknown>>)
      : [];
    const nextAttachments = existing.filter((attachment) => {
      return attachment?.id !== attachmentId;
    });

    if (nextAttachments.length === existing.length) {
      return c.json({ error: "Attachment not found" }, 404);
    }

    const updated = await taskService.updateTask(db, taskId, {
      attachments: nextAttachments,
    });
    if (!updated) return c.json({ error: "Not found" }, 404);

    c.executionCtx.waitUntil(
      broadcastToUser(c.env.UserOpLog, user.id, {
        type: "task.updated",
        task: updated,
      }),
    );
    return c.json(updated);
  }),
);

// Mark a task's Liaoran activity as reviewed. Updates the row's
// clarifyReviewedAt and broadcasts so the inbox + dialog refresh.
tasksRouter.post("/:taskId/ack-review", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const taskId = c.req.param("taskId");
    const reviewedRow = await clarifyService.ackClarifyReview(db, taskId);
    if (!reviewedRow) return c.json({ error: "Not found" }, 404);
    const task = await taskService.getTask(db, taskId);
    const reviewedTask = task
      ? {
          ...task,
          clarifyLastRunId: reviewedRow.clarifyLastRunId,
          clarifyLastTouchedAt: reviewedRow.clarifyLastTouchedAt,
          clarifyReviewedAt: reviewedRow.clarifyReviewedAt,
        }
      : null;
    if (reviewedTask) {
      c.executionCtx.waitUntil(
        broadcastToUser(c.env.UserOpLog, user.id, {
          type: "task.updated",
          task: reviewedTask,
        }),
      );
    }
    return c.json({ ok: true, task: reviewedTask });
  }),
);

// Ask the user's Liaoran agent to triage this task's GTD fields. The
// run is a `gtd-task-triage` agent_task pointed at the original task —
// no internal task row is created and the original's assigneeId stays
// untouched. Mirrors apps/server's POST /tasks/:taskId/ask-ai.
//
// Run dispatch is deferred to the run-driver rewrite — for now this
// endpoint creates the agent_task row in `pending` and returns 201; the
// new dispatcher will pick it up.
tasksRouter.post("/:taskId/ask-ai", zValidator("json", AskAiInput), (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const taskId = c.req.param("taskId");
    const task = await taskService.getTask(db, taskId);
    if (!task) return c.json({ error: "Task not found" }, 404);
    const input = c.req.valid("json");
    const triggerCommentId = input.triggerCommentId ?? null;
    assertTaskStatus(task.status);
    const statusGate = taskLiaoranStatusGate(task.status, input.source);
    if (!statusGate.ok) {
      return c.json(
        {
          error: statusGate.message,
          code: statusGate.code,
        },
        400,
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

    const result = await taskWorkflowService.queueClarify(db, {
      kind: "gtd-task-triage",
      targetTaskId: taskId,
      agentId: liaoran.id,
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

    const stub = await getAgentByName(c.env.LiaoranTaskAgent, result.taskId);
    const brief = triggerCommentId
      ? `The user just left a new comment on task ${taskId}. Read it via task_view (returns recent comments) and respond. Continue the existing Liaoran task activity instead of starting a separate plan.`
      : `Triage task ${taskId}.`;
    await stub.startTask({
      userId: user.id,
      agentId: liaoran.id,
      agentTaskId: result.taskId,
      taskId,
      kind: "gtd-task-triage",
      brief,
      provider: binding.provider,
      model: binding.model,
      systemPrompt: liaoran.botConfig?.systemPrompt ?? undefined,
      responseLanguage: responseLanguageFromHeaders(c.req.raw.headers),
    });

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

// List Clarify runs launched against this task (kind="gtd-task-triage").
tasksRouter.get("/:taskId/clarify-history", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const taskId = c.req.param("taskId");
    const rows = await clarifyService.listClarifyHistoryForTask(db, taskId);
    return c.json(rows);
  }),
);

tasksRouter.delete("/:taskId", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const taskId = c.req.param("taskId");
    const result = await taskService.deleteTask(db, taskId);
    if (!result) return c.json({ error: "Not found" }, 404);
    c.executionCtx.waitUntil(
      broadcastToUser(
        c.env.UserOpLog,
        user.id,
        result.action === "deleted"
          ? { type: "task.deleted", taskId }
          : { type: "task.updated", task: result.task },
      ),
    );
    c.executionCtx.waitUntil(
      deleteTaskReminder(c.env.UserOpLog, user.id, taskId),
    );
    return c.json({ ok: true, ...result });
  }),
);
