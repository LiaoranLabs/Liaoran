import { ACTIVE_AGENT_TASK_STATUSES } from "@liaoran/shared";
import type { AgentRunRequestBody } from "@liaoran/shared/agent/run-request";
import { getAgentByName } from "agents";
import { Hono } from "hono";
import type { TenantDb } from "../db";
import {
  applyServerProviderProjection,
  requireDispatchBinding,
} from "../lib/ai-providers";
import { assertCanStartAi } from "../lib/billing/ai-usage";
import {
  BillingLimitError,
  billingLimitErrorToHttpResponse,
} from "../lib/billing/errors";
import { broadcastToUser } from "../lib/broadcast";
import { log } from "../lib/log";
import { shouldUseQuietTaskAssistantLifecycle } from "../lib/task-automation-mode";
import { withAuthedTenantDb } from "../lib/with-auth";
import * as agentService from "../services/agent";
import {
  commentTriggeredBrief,
  manualRunBrief,
  startAgentExecutionRun,
} from "../services/agent-dispatch";
import * as agentTaskService from "../services/agent-task";
import { getComment } from "../services/comment";
import * as projectService from "../services/project";
import * as taskService from "../services/task";
import { abortActiveTasksForTask } from "../services/task-workflow";
import {
  setUserLanguagePreference,
  userLanguagePreferenceFromHeaders,
} from "../services/user-language-preference";

export const agentsRouter = new Hono<{ Bindings: Env }>();

function persistRequestLanguagePreference(
  db: TenantDb,
  headers: Headers,
  waitUntil: (promise: Promise<unknown>) => void,
) {
  const locale = userLanguagePreferenceFromHeaders(headers);
  if (!locale) return undefined;
  const observedAt = new Date();
  waitUntil(
    setUserLanguagePreference(db, locale, { observedAt }).catch((error) => {
      log.warn("agents", "user language preference write failed", {
        locale,
        error: error instanceof Error ? error.message : String(error),
      });
    }),
  );
  return { locale, observedAt: observedAt.getTime() };
}

agentsRouter.get("/tasks", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
    const taskId = c.req.query("taskId") ?? undefined;
    const agentId = c.req.query("agentId") ?? undefined;
    const status = c.req.query("status") ?? undefined;
    const includeTotal = c.req.query("includeTotal") === "1";
    const limit = Math.min(
      Math.max(Number.parseInt(c.req.query("limit") ?? "20", 10) || 20, 1),
      100,
    );
    const offset = Math.max(
      Number.parseInt(c.req.query("offset") ?? "0", 10) || 0,
      0,
    );

    if (taskId) {
      return c.json(await agentService.listTasksForCard(db, taskId, status));
    }

    if (agentId) {
      const rows = await agentService.listTasksForAgent(db, agentId, {
        status,
        limit,
        offset,
      });
      if (includeTotal) {
        const total = await agentService.countTasksForAgent(
          db,
          agentId,
          status,
        );
        return c.json({ rows, total });
      }
      return c.json(rows);
    }

    const accessibleIds = await agentService.listAccessibleAgentIds(
      db,
      db.userId,
    );

    const statusFilter =
      status === "active" ? [...ACTIVE_AGENT_TASK_STATUSES] : status;
    const rows = await agentService.listTasksForAgentIds(
      db,
      accessibleIds,
      statusFilter,
    );
    return c.json(rows);
  }),
);

agentsRouter.get("/tasks/:agentTaskId/messages", (c) =>
  withAuthedTenantDb(c, async (_user, db) => {
    const agentTaskId = c.req.param("agentTaskId");
    if (!(await agentTaskService.getAgentTask(db, agentTaskId))) {
      return c.json({ error: "Not found" }, 404);
    }
    const stub = await getAgentByName(c.env.LiaoranTaskAgent, agentTaskId);
    return c.json(await stub.getTerminalHistory(c.req.query("before")));
  }),
);

agentsRouter.get("/tasks/:agentTaskId", (c) =>
  withAuthedTenantDb(c, async (_user, db) => {
    const agentTaskId = c.req.param("agentTaskId");
    const row = await agentTaskService.getAgentTask(db, agentTaskId);
    if (!row) return c.json({ error: "Not found" }, 404);
    const agent = await agentService.getAgent(db, row.agentId);

    let workspaceProjectId: string | null = null;
    if (row.taskId) {
      const task = await taskService.getTask(db, row.taskId);
      if (task?.projectId) workspaceProjectId = task.projectId;
    }
    let workspaceProjectName: string | null = null;
    if (workspaceProjectId) {
      const project = await projectService.getProject(db, workspaceProjectId);
      workspaceProjectName = project?.name ?? null;
    }

    return c.json({
      ...row,
      agentName: agent?.name ?? null,
      workspaceProjectId,
      workspaceProjectName,
    });
  }),
);

agentsRouter.get("/", (c) =>
  withAuthedTenantDb(c, async (_user, db) => {
    const includeHumans = c.req.query("includeHumans") === "1";
    const rows = await agentService.listAgents(db, { includeHumans });
    return c.json(rows.map((row) => applyServerProviderProjection(c.env, row)));
  }),
);

agentsRouter.get("/:id", (c) =>
  withAuthedTenantDb(c, async (_user, db) => {
    const agent = await agentService.getAgent(db, c.req.param("id"));
    if (!agent) return c.json({ error: "Not found" }, 404);
    return c.json(applyServerProviderProjection(c.env, agent));
  }),
);

agentsRouter.post("/:agentId/run", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
    const agentId = c.req.param("agentId");
    const requestLocale = persistRequestLanguagePreference(
      db,
      c.req.raw.headers,
      (promise) => c.executionCtx.waitUntil(promise),
    );
    const body = await c.req
      .json<Partial<AgentRunRequestBody>>()
      .catch(() => ({}) as Partial<AgentRunRequestBody>);
    const taskId = body.taskId;
    if (!taskId) {
      return c.json({ error: "taskId is required" }, 400);
    }
    const str = (value: unknown): string | null =>
      typeof value === "string" && value ? value : null;
    const resumeAgentTaskId = str(body.resumeAgentTaskId);
    const resumeAgentTaskStartedAt = str(body.resumeAgentTaskStartedAt);
    const triggerCommentId = str(body.triggerCommentId);
    const triggerCommentText = str(body.triggerCommentText)?.trim() ?? null;

    const [task, storedTriggerComment] = await Promise.all([
      taskService.getTask(db, taskId),
      triggerCommentId ? getComment(db, triggerCommentId) : null,
    ]);
    if (!task) return c.json({ error: "Task not found" }, 404);
    if (
      triggerCommentId &&
      ((storedTriggerComment && storedTriggerComment.taskId !== taskId) ||
        (!storedTriggerComment && !triggerCommentText))
    ) {
      return c.json({ error: "Invalid triggering comment" }, 400);
    }

    let taskForDispatch = task;
    if (body.mode === "handover" && !triggerCommentId && !resumeAgentTaskId) {
      if (task.assigneeId !== agentId) {
        const updated = await taskService.updateTask(db, taskId, {
          assigneeId: agentId,
        });
        if (!updated) return c.json({ error: "Task not found" }, 404);
        taskForDispatch = updated;
      }
    }
    const binding = requireDispatchBinding(c.env);
    if (!binding.ok) return c.json(binding.body, binding.status);

    const brief = triggerCommentId
      ? commentTriggeredBrief({
          taskId,
          trigger: "comment",

          text: storedTriggerComment?.text ?? triggerCommentText,
        })
      : manualRunBrief(taskId);

    let result;
    try {
      result = await startAgentExecutionRun(c.env, db, {
        userId: db.userId,
        initiatedByUserId: user.id,
        agentId,
        taskId,
        brief,
        triggerCommentId,
        resumeAgentTaskId,
        resumeAgentTaskStartedAt,
        responseLanguage: requestLocale?.locale,
        responseLanguageObservedAt: requestLocale?.observedAt,

        quietScheduledAutomation: await shouldUseQuietTaskAssistantLifecycle(
          taskForDispatch,
          { triggerCommentId, resumeAgentTaskId },
        ),
      });
    } catch (error) {
      if (error instanceof BillingLimitError) {
        const response = billingLimitErrorToHttpResponse(error);
        return c.json(response.body, response.status);
      }
      throw error;
    }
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

    return c.json({ id: result.agentTaskId }, 201);
  }),
);

agentsRouter.post("/:agentId/chats", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
    const agentId = c.req.param("agentId");
    const agent = await agentService.getAgent(db, agentId);
    if (!agent) return c.json({ error: "Agent not found" }, 404);
    const requestLocale = persistRequestLanguagePreference(
      db,
      c.req.raw.headers,
      (promise) => c.executionCtx.waitUntil(promise),
    );

    const binding = requireDispatchBinding(c.env);
    if (!binding.ok) return c.json(binding.body, binding.status);

    const existing = await agentTaskService.findOpenChatForAgent(db, agentId);
    if (existing) {
      return c.json(
        {
          agentTaskId: existing.id,
          agentId,
          agentName: agent.name,
          reused: true,
        },
        200,
      );
    }

    try {
      await assertCanStartAi(c.env, db.userId, db);
    } catch (error) {
      if (error instanceof BillingLimitError) {
        const response = billingLimitErrorToHttpResponse(error);
        return c.json(response.body, response.status);
      }
      throw error;
    }

    const row = await agentTaskService.createAgentTask(db, {
      agentId,
      initiatedByUserId: user.id,
      taskId: null,
      kind: "chat",
    });
    if (!row) return c.json({ error: "Failed to create chat" }, 500);

    await agentTaskService.markAgentTaskDiscussing(db, row.id);

    const stub = await getAgentByName(c.env.LiaoranTaskAgent, row.id);
    await stub.startChat({
      userId: db.userId,
      initiatedByUserId: user.id,
      agentId,
      agentTaskId: row.id,
      taskId: null,
      kind: "chat",
      provider: binding.provider,
      model: binding.model,
      responseLanguage: requestLocale?.locale,
      responseLanguageObservedAt: requestLocale?.observedAt,
    });

    return c.json(
      { agentTaskId: row.id, agentId, agentName: agent.name, reused: false },
      201,
    );
  }),
);

agentsRouter.post("/tasks/:agentTaskId/end-chat", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
    const agentTaskId = c.req.param("agentTaskId");
    const row = await agentTaskService.getAgentTask(db, agentTaskId);
    if (!row) return c.json({ error: "Agent task not found" }, 404);
    if (row.kind !== "chat") {
      return c.json(
        { error: "end-chat is only valid for agent-chat runs" },
        400,
      );
    }
    if (row.completedAt) return c.json({ ok: true, alreadyClosed: true });

    await agentTaskService.completeAgentTask(db, agentTaskId, {
      summary: row.summary ?? undefined,
    });
    c.executionCtx.waitUntil(
      broadcastToUser(c.env.UserData, db.userId, {
        type: "agent.chat-ended",
        agentId: row.agentId,
        agentTaskId,
      }),
    );
    return c.json({ ok: true });
  }),
);

agentsRouter.post("/tasks/:agentTaskId/stop", (c) =>
  withAuthedTenantDb(c, async (_user, db) => {
    const agentTaskId = c.req.param("agentTaskId");
    const agentTask = await agentTaskService.getAgentTask(db, agentTaskId);
    if (!agentTask) return c.json({ error: "Agent task not found" }, 404);

    const stub = await getAgentByName(c.env.LiaoranTaskAgent, agentTaskId);
    await stub.abort();

    if (agentTask.kind === "chat") {
      await agentTaskService.markAgentTaskDiscussing(db, agentTaskId);
    } else if (agentTask.status === "discussion") {
      await agentTaskService.completeAgentTask(db, agentTaskId);
    } else if (agentTask.taskId) {
      await abortActiveTasksForTask(db, {
        taskId: agentTask.taskId,
        error: "stopped by user",
        outcome: "stopped",
      });
    } else {
      await agentTaskService.stopAgentTask(db, agentTaskId);
    }

    return c.json({ ok: true });
  }),
);

agentsRouter.delete("/tasks/:agentTaskId", (c) =>
  withAuthedTenantDb(c, async (user, db) => {
    const agentTaskId = c.req.param("agentTaskId");
    const row = await agentTaskService.getAgentTask(db, agentTaskId);
    if (!row) return c.json({ error: "Agent task not found" }, 404);

    if (!["completed", "failed", "stopped"].includes(row.status)) {
      return c.json(
        {
          error:
            "Run is still active. Stop the run or end the chat before deleting.",
          code: "run_active",
          status: row.status,
        },
        409,
      );
    }

    const ok = await agentTaskService.deleteAgentTask(db, agentTaskId);
    if (!ok) {
      const current = await agentTaskService.getAgentTask(db, agentTaskId);
      if (!current) return c.json({ error: "Agent task not found" }, 404);
      return c.json(
        {
          error: "Run is still active. Stop it before deleting.",
          code: "run_active",
          status: current.status,
        },
        409,
      );
    }

    c.executionCtx.waitUntil(
      broadcastToUser(c.env.UserData, db.userId, {
        type: "agent.task-deleted",
        agentId: row.agentId,
        agentTaskId,
        taskId: row.taskId,
      }),
    );

    return c.json({ ok: true });
  }),
);
