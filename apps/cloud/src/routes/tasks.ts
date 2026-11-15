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
import { withAuthedTenantDb } from "../lib/with-auth";
import * as agentReviewService from "../services/agent-review";
import * as projectWorkspaceService from "../services/project-workspace";
import * as taskService from "../services/task";
import { getOnboardingTaskSource } from "../services/onboarding";
import {
  getUserLanguagePreference,
  userLanguagePreferenceFromHeaders,
} from "../services/user-language-preference";

export const tasksRouter = new Hono<{ Bindings: Env }>();

tasksRouter.get("/:taskId/source", (c) =>
  withAuthedTenantDb(c, async (_user, db) => {
    const taskId = c.req.param("taskId");
    if (!(await taskService.getTask(db, taskId)))
      return c.json({ error: "Not found" }, 404);
    const locale =
      userLanguagePreferenceFromHeaders(c.req.raw.headers) ??
      (await getUserLanguagePreference(db))?.locale ??
      "en";
    const source = await getOnboardingTaskSource(db, taskId, locale);
    return c.json({ source });
  }),
);

tasksRouter.post("/:taskId/attachments", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
    const taskId = c.req.param("taskId");
    const task = await taskService.getTask(db, taskId);
    if (!task) return c.json({ error: "Not found" }, 404);

    const body = await c.req.parseBody({ all: true });
    const raw = body.files;
    const candidates = Array.isArray(raw) ? raw : raw ? [raw] : [];
    const files = candidates.filter((v): v is File => v instanceof File);
    if (files.length === 0) {
      return c.json(
        { error: "No files in upload (expected field `files`)." },
        400,
      );
    }

    const projectId = task.projectId ?? null;

    const projectDir = projectId
      ? await projectWorkspaceService.resolveProjectDir(db, projectId)
      : null;
    const stub = await getAgentByName(c.env.UserWorkspace, db.userId);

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

      const dupIdx = existing.findIndex((a) =>
        attachmentTargetMatches(a, target),
      );
      const next = {
        id:
          dupIdx >= 0 && typeof existing[dupIdx].id === "string"
            ? (existing[dupIdx].id as string)
            : crypto.randomUUID(),
        kind: "file" as const,
        title: displayTitle,
        uri: target.uri,
        mimeType: file.type || undefined,
        size: file.size,
        projectId: target.projectId,
        path: target.path,
        source: "manual_upload" as const,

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
      broadcastToUser(c.env.UserData, db.userId, {
        type: "task.updated",
        task: updated,
      }),
    );
    return c.json(updated);
  }),
);

tasksRouter.delete("/:taskId/attachments/:attachmentId", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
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
      broadcastToUser(c.env.UserData, db.userId, {
        type: "task.updated",
        task: updated,
      }),
    );
    return c.json(updated);
  }),
);

tasksRouter.post("/:taskId/ack-review", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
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
        broadcastToUser(c.env.UserData, db.userId, {
          type: "task.updated",
          task: reviewedTask,
        }),
      );
    }
    return c.json({ ok: true, task: reviewedTask });
  }),
);
