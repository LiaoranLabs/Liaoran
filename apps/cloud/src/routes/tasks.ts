import { getAgentByName } from "agents";
import { Hono } from "hono";
import {
  asBillingLimitError,
  billingLimitErrorToHttpResponse,
} from "../lib/billing/errors";
import { broadcastToUser } from "../lib/broadcast";
import { sanitizeUploadFilename } from "../lib/filename";
import {
  attachmentTargetMatches,
  buildTaskAttachmentUploadTarget,
  type TaskAttachmentUploadTarget,
} from "../lib/task-attachment-upload-target";
import { withAuthedUserDb } from "../lib/with-auth";
import * as agentReviewService from "../services/agent-review";
import * as projectWorkspaceService from "../services/project-workspace";
import * as taskService from "../services/task";

export const tasksRouter = new Hono<{ Bindings: Env }>();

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
    // Pinned project dir — resolves for EVERY project (deterministic
    // /projects/<id>, legacy rows override), so project-task uploads
    // can't 400 on a missing row anymore.
    const projectDir = projectId
      ? await projectWorkspaceService.resolveProjectDir(db, projectId)
      : null;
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
        projectWorkspacePath: projectDir,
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
      try {
        // Stream over the RPC boundary: writeFileBytes carries the
        // whole file as ONE RPC arg and dies at the 32MiB cap (a 94MB
        // attachment upload hit it). The stream + declared size rides
        // the transport uncapped and pipes straight to R2 in the DO.
        await stub.writeFileStream(
          target.storagePath,
          file.stream(),
          file.type || undefined,
          file.size,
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
      broadcastToUser(c.env.UserData, user.id, {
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
      broadcastToUser(c.env.UserData, user.id, {
        type: "task.updated",
        task: updated,
      }),
    );
    return c.json(updated);
  }),
);

// Mark a task's Liaoran activity as reviewed. Updates the row's
// agentReviewedAt and broadcasts so the inbox + dialog refresh.
tasksRouter.post("/:taskId/ack-review", (c) =>
  withAuthedUserDb(c, async (user, db) => {
    const taskId = c.req.param("taskId");
    const reviewedRow = await agentReviewService.ackAgentReview(db, taskId);
    if (!reviewedRow) return c.json({ error: "Not found" }, 404);
    const task = await taskService.getTask(db, taskId);
    const reviewedTask = task
      ? {
          ...task,
          agentLastRunId: reviewedRow.agentLastRunId,
          agentLastTouchedAt: reviewedRow.agentLastTouchedAt,
          agentReviewedAt: reviewedRow.agentReviewedAt,
        }
      : null;
    if (reviewedTask) {
      c.executionCtx.waitUntil(
        broadcastToUser(c.env.UserData, user.id, {
          type: "task.updated",
          task: reviewedTask,
        }),
      );
    }
    return c.json({ ok: true, task: reviewedTask });
  }),
);
