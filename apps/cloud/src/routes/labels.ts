import { zValidator } from "@hono/zod-validator";
import { CreateLabelInput, UpdateLabelInput } from "@liaoran/shared";
import { Hono } from "hono";
import { broadcastTaskUpdated } from "../lib/broadcast";
import { type RouteEnv, withAuthedUserDb } from "../lib/with-auth";
import * as labelService from "../services/label";
import * as taskService from "../services/task";

export const labelsRouter = new Hono<{ Bindings: RouteEnv }>();

function parseKind(value: string | undefined): "label" | "context" {
  return value === "context" ? "context" : "label";
}

// List labels (optional projectId filter; "global" string for null projectId)
labelsRouter.get("/", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const projectId = c.req.query("projectId");
    const kind = parseKind(c.req.query("kind"));
    if (projectId === "global") {
      return c.json(await labelService.listLabels(db, null, kind));
    }
    return c.json(
      await labelService.listLabels(db, projectId ?? undefined, kind),
    );
  }),
);

// List labels with attached open-task counts (same projectId convention as /)
labelsRouter.get("/with-counts", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const projectId = c.req.query("projectId");
    const kind = parseKind(c.req.query("kind"));
    if (projectId === "global") {
      return c.json(await labelService.listLabelsWithCounts(db, null, kind));
    }
    return c.json(
      await labelService.listLabelsWithCounts(
        db,
        projectId ?? undefined,
        kind,
      ),
    );
  }),
);

labelsRouter.post("/", zValidator("json", CreateLabelInput), (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const input = c.req.valid("json");
    return c.json(await labelService.createLabel(db, input), 201);
  }),
);

labelsRouter.get("/:name", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const row = await labelService.getLabel(db, c.req.param("name"));
    if (!row) return c.json({ error: "Not found" }, 404);
    return c.json(row);
  }),
);

// List tasks attached to a label
labelsRouter.get("/:name/tasks", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    return c.json(
      await labelService.listTasksForLabel(db, c.req.param("name")),
    );
  }),
);

labelsRouter.patch("/:name", zValidator("json", UpdateLabelInput), (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const input = c.req.valid("json");
    const row = await labelService.updateLabel(
      db,
      c.req.param("name"),
      input,
    );
    if (!row) return c.json({ error: "Not found" }, 404);
    return c.json(row);
  }),
);

labelsRouter.post("/:name/rename", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    const body = (await c.req.json<{ name?: string }>().catch(() => ({}))) as {
      name?: string;
    };
    const newName = typeof body.name === "string" ? body.name : "";
    if (!newName.trim()) {
      return c.json({ error: "name is required" }, 400);
    }
    try {
      const row = await labelService.renameLabel(
        db,
        c.req.param("name"),
        newName,
      );
      return c.json(row);
    } catch (err) {
      const message = err instanceof Error ? err.message : "unknown";
      if (message === "not-found") return c.json({ error: message }, 404);
      if (message === "conflict") return c.json({ error: message }, 409);
      if (message === "invalid-name") return c.json({ error: message }, 400);
      throw err;
    }
  }),
);

labelsRouter.delete("/:name", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    await labelService.deleteLabel(db, c.req.param("name"));
    return c.json({ ok: true });
  }),
);

// List labels attached to a task
labelsRouter.get("/for-task/:taskId", (c) =>
  withAuthedUserDb(c, async (_user, db) => {
    return c.json(
      await labelService.listLabelsForTask(
        db,
        c.req.param("taskId"),
        parseKind(c.req.query("kind")),
      ),
    );
  }),
);

// Attach a label to a task — broadcast so other clients (e.g. web
// while mobile attaches) refresh without waiting for a manual reload.
labelsRouter.post("/:name/tasks/:taskId", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const taskId = c.req.param("taskId");
    await labelService.addLabelToTask(db, taskId, c.req.param("name"));
    const row = await taskService.getTask(db, taskId);
    c.executionCtx.waitUntil(
      broadcastTaskUpdated(c.env.UserOpLog, user.id, row),
    );
    return c.json({ ok: true });
  }),
);

// Detach a label from a task
labelsRouter.delete("/:name/tasks/:taskId", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const taskId = c.req.param("taskId");
    await labelService.removeLabelFromTask(db, taskId, c.req.param("name"));
    const row = await taskService.getTask(db, taskId);
    c.executionCtx.waitUntil(
      broadcastTaskUpdated(c.env.UserOpLog, user.id, row),
    );
    return c.json({ ok: true });
  }),
);
