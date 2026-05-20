import { getAgentByName } from "agents";
import { zValidator } from "@hono/zod-validator";
import {
  CreateTaskInput,
  QuickCaptureInput,
  TaskQueryInput,
  UpdateTaskInput,
} from "@liaoran/shared";
import { Hono } from "hono";
import {
  resolveProjectPath,
  withTrailingSlash,
} from "../agent/workspace-paths";
import { resolveDispatchBinding } from "../lib/ai-providers";
import { broadcastToUser } from "../lib/broadcast";
import { withAuthedUserDb } from "../lib/with-auth";
import * as agentService from "../services/agent";
import * as clarifyService from "../services/clarify";
import * as projectWorkspaceService from "../services/project-workspace";
import * as taskService from "../services/task";
import * as taskWorkflowService from "../services/task-workflow";

export const tasksRouter = new Hono<{ Bindings: Env }>();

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
    const row = await taskService.quickCapture(db, { raw: input.raw, id: input.id });
    if (row) {
      c.executionCtx.waitUntil(
        broadcastToUser(c.env.UserRoom, user.id, {
          type: "task.created",
          task: row,
        }),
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
      parentTaskId: input.parentTaskId ?? null,
      assigneeId: input.assigneeId ?? null,
    });
    if (row) {
      // `task.created` (not `task.updated`) — the WS receivers in
      // other tabs / clients haven't seen this row yet, and the
      // task.updated handler short-circuits the prefix invalidation
      // when its surgical patch can't find the row in cache.
      c.executionCtx.waitUntil(
        broadcastToUser(c.env.UserRoom, user.id, {
          type: "task.created",
          task: row,
        }),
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
      broadcastToUser(c.env.UserRoom, user.id, {
        type: "task.updated",
        task: row,
      }),
    );
    return c.json(row);
  }),
);

// Manual upload — user picks files in the task detail dialog, server
// writes them to the task's project workspace and appends a
// "manual_upload" attachment row per file. Multipart body with the
// field name `files` (one or many).
//
// Requires the task to be bound to a project — uploads live in a
// project's shared workspace, and a project-less task has nowhere
// durable to put them. The web UI hides the upload button in that
// case; this is the server-side guard.
tasksRouter.post("/:taskId/attachments", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const taskId = c.req.param("taskId");
    const task = await taskService.getTask(db, taskId);
    if (!task) return c.json({ error: "Not found" }, 404);
    if (!task.projectId) {
      return c.json(
        {
          error:
            "Cannot upload to a task without a project. Assign a project first.",
        },
        400,
      );
    }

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

    const projectId = task.projectId;
    const projectWs = await projectWorkspaceService.getDefaultWorkspace(
      db,
      projectId,
    );
    if (!projectWs) {
      return c.json(
        {
          error:
            "Task's project has no default workspace directory configured.",
        },
        400,
      );
    }
    const projectPrefix = withTrailingSlash(projectWs.path);
    const stub = await getAgentByName(c.env.UserWorkspace, user.id);

    const now = new Date().toISOString();
    const existing = Array.isArray(task.attachments)
      ? [...(task.attachments as Array<Record<string, unknown>>)]
      : [];

    // Whitelist filename chars — anything that could escape the
    // `/uploads/` directory or break sqlite path indexing gets
    // replaced with `_`. Leading dots are stripped so a user can't
    // accidentally upload `.htaccess` (or similar) into the workspace.
    function sanitize(name: string): string {
      const base = name.replace(/^.*[\\/]/, "");
      const stripped = base.replace(/^\.+/, "");
      const safe = stripped.replace(/[^a-zA-Z0-9._-]/g, "_");
      return safe.length > 0 ? safe : "upload";
    }

    // `<project-dir>/uploads/` is shared across tasks in the same
    // project. Re-uploading the same filename from the same task
    // overwrites in place (kept the previous attachment id +
    // createdAt). Re-uploading from a different task picks a fresh
    // `<base>-N.<ext>` suffix so we never clobber another task's
    // file.
    async function pickUploadPath(safeName: string): Promise<string> {
      const baseRel = `/uploads/${safeName}`;
      const sameTask = existing.findIndex(
        (a) => a.projectId === projectId && a.path === baseRel,
      );
      if (sameTask >= 0) return baseRel;
      const absBase = resolveProjectPath(projectPrefix, baseRel);
      if (!(await stub.exists(absBase))) return baseRel;

      const dotIdx = safeName.lastIndexOf(".");
      const stem = dotIdx > 0 ? safeName.slice(0, dotIdx) : safeName;
      const ext = dotIdx > 0 ? safeName.slice(dotIdx) : "";
      for (let n = 1; n < 1000; n++) {
        const candidate = `/uploads/${stem}-${n}${ext}`;
        if (
          !(await stub.exists(resolveProjectPath(projectPrefix, candidate)))
        )
          return candidate;
      }
      // Astronomically unlikely; randomize so we never throw from
      // here. A user with 999 collisions on the same filename has
      // bigger problems.
      return `/uploads/${stem}-${crypto.randomUUID().slice(0, 6)}${ext}`;
    }

    for (const file of files) {
      // Path stays a-z0-9._- so it round-trips through sqlite indices
      // and url-encoding; `title` keeps the user's original (e.g.,
      // unicode filenames) so the chip reads naturally in the UI.
      const safeName = sanitize(file.name);
      const path = await pickUploadPath(safeName);
      const displayTitle = file.name.replace(/^.*[\\/]/, "") || safeName;
      const bytes = new Uint8Array(await file.arrayBuffer());
      await stub.writeFileBytes(
        resolveProjectPath(projectPrefix, path),
        bytes,
        file.type || undefined,
      );

      const dupIdx = existing.findIndex(
        (a) => a.projectId === projectId && a.path === path,
      );
      const next = {
        id: (dupIdx >= 0 && typeof existing[dupIdx].id === "string"
          ? (existing[dupIdx].id as string)
          : crypto.randomUUID()),
        kind: "file" as const,
        title: displayTitle,
        uri: `/projects/${projectId}?file=${encodeURIComponent(path)}`,
        mimeType: file.type || undefined,
        size: file.size,
        projectId,
        path,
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
      broadcastToUser(c.env.UserRoom, user.id, {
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
    const row = await clarifyService.ackClarifyReview(db, taskId);
    if (!row) return c.json({ error: "Not found" }, 404);
    c.executionCtx.waitUntil(
      broadcastToUser(c.env.UserRoom, user.id, {
        type: "task.updated",
        task: row,
      }),
    );
    return c.json({ ok: true });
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
tasksRouter.post("/:taskId/ask-ai", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const taskId = c.req.param("taskId");
    const task = await taskService.getTask(db, taskId);
    if (!task) return c.json({ error: "Task not found" }, 404);
    // Clarify only makes sense on raw inbox captures — once a task has
    // been triaged out (next/waiting/done/etc) the Clarify step is
    // already past per GTD.
    if (task.status !== "inbox") {
      return c.json(
        {
          error: "Clarify is only available on inbox tasks.",
          code: "not_inbox",
        },
        400,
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

    const result = await taskWorkflowService.queueClarify(db, {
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

    const stub = await getAgentByName(c.env.LiaoranTaskAgent, result.taskId);
    await stub.startTask({
      userId: user.id,
      agentId: liaoran.id,
      agentTaskId: result.taskId,
      taskId,
      kind: "gtd-task-triage",
      brief: `Triage task ${taskId}.`,
      provider: binding.provider,
      model: binding.model,
      systemPrompt: liaoran.botConfig?.systemPrompt ?? undefined,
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
      broadcastToUser(c.env.UserRoom, user.id, {
        type: "task.updated",
        task: { id: taskId, ...result },
      }),
    );
    return c.json({ ok: true, ...result });
  }),
);
