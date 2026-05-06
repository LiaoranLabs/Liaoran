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
import * as liaoranService from "../services/liaoran";
import * as taskService from "../services/task";

export const tasksRouter = new Hono<{ Bindings: RouteEnv }>();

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
    // Stub: collapse the multi-value filters to first value for the
    // simple service. Faceted filtering across arrays + search is on
    // the proper-implementation list when apps/web actually exercises
    // them.
    const result = await taskService.queryTasks(db, {
      status: input.statuses?.[0],
      projectId: input.projectIds?.[0],
      includeArchived: input.includeArchived,
      kind: input.kind,
      limit: input.limit,
      offset: input.offset,
    });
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
