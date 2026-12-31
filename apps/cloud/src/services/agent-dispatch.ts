import { getAgentByName } from "agents";
import { eq } from "drizzle-orm";
import {
  SCHEDULED_RUN_FINISH_TOOL,
  SILENT_MARKER,
} from "../agent/scheduled-automation";
import type { TaskEvent } from "@liaoran/shared";
import type { TenantDb } from "../db";
import { tasks } from "../db/schema/tenant";
import { DEFAULT_AI_MODE, normalizeAiMode } from "../lib/ai-provider/types";
import { readAiProviderDefault, requireDispatchBinding } from "../lib/ai-providers";
import { assertCanStartAi } from "../lib/billing/ai-usage";
import { log } from "../lib/log";
import type { AgentActor } from "../agent/actor";
import * as agentService from "./agent";
import { failAgentTaskIfPending, setInitiatingUser } from "./agent-task";
import { queueAgentTaskForTask } from "./task-workflow";

export const BRIEF_WORKSPACE_SUFFIX =
  " The project workspace (if any) is already mounted as your file workspace.";

const SCHEDULED_OUTPUT_PROTOCOL = `Follow the Task Automation Output Contract: post only new, useful results with task_comment, then call ${SCHEDULED_RUN_FINISH_TOOL}; if there is nothing worth posting, write only ${SILENT_MARKER}.`;

const BRIEF_COMMENT_MAX_CHARS = 2000;
const BRIEF_SCOPE_GUARD =
  "Don't quietly widen the task's scope or mark it done.";

function clampChars(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export function commentTriggeredBrief(params: {
  taskId: string;

  trigger: "comment" | "mention";
  text: string | null;
}): string {
  const lead =
    params.trigger === "mention"
      ? `The user just mentioned you in a comment on task ${params.taskId}`
      : `The user just left a new comment on task ${params.taskId}`;
  const text = params.text?.trim();
  if (!text) {
    return `${lead}. Read it via task_view (returns recent comments) and respond to what it asks. ${BRIEF_SCOPE_GUARD}${BRIEF_WORKSPACE_SUFFIX}`;
  }
  const quoted = clampChars(text, BRIEF_COMMENT_MAX_CHARS);

  return `${lead}:\n\n<user_comment>\n${quoted}\n</user_comment>\n\nAnswer what the comment asks. ${BRIEF_SCOPE_GUARD} Respond via task_comment; earlier context is available through task_view.${BRIEF_WORKSPACE_SUFFIX}`;
}

export function manualRunBrief(taskId: string): string {
  return `Work on task ${taskId}. Read its description, comments, and acceptance criteria with task_view, then do the work; when it calls for a document, write it into the project workspace and attach it to the task. Don't mark it done: the user reviews the result. If you can't finish, set status "blocked" with a blockerReason and say in a task_comment exactly what the user needs to do.${BRIEF_WORKSPACE_SUFFIX}`;
}

export function scheduledTriggeredBrief(params: {
  taskId: string;
  triggerAt: string;
  recurring: boolean;
  quietScheduledAutomation?: boolean;
}): string {
  const timing = `task ${params.taskId} just reached its scheduled time (${params.triggerAt})`;
  if (params.recurring && params.quietScheduledAutomation) {
    return `Scheduled automation run: recurring ${timing}. Read it with task_view and follow its instructions. ${SCHEDULED_OUTPUT_PROTOCOL}${BRIEF_WORKSPACE_SUFFIX}`;
  }
  if (params.recurring) {
    return `Scheduled recurring run: ${timing}. Read it with task_view and follow its instructions. Do not mark it done; the scheduler advances it after this run. ${SCHEDULED_OUTPUT_PROTOCOL}${BRIEF_WORKSPACE_SUFFIX}`;
  }
  return `Scheduled run: ${timing}. Read its description with task_view, do the work, and mark it done via task_update when finished — or leave a comment explaining a real blocker. ${SCHEDULED_OUTPUT_PROTOCOL}${BRIEF_WORKSPACE_SUFFIX}`;
}

export function taskEventTriggeredBrief(params: {
  taskId: string;
  event: TaskEvent;
  sourcePositions: Record<string, number>;
  count: number;
}): string {
  const sourceTaskIds = Object.keys(params.sourcePositions);
  return `Task event automation: ${params.count} user-side ${params.event} event(s) triggered control task ${params.taskId}. Read that control task with task_view and follow its instructions for the affected tasks. Source task IDs (up to 200): ${JSON.stringify(sourceTaskIds)}. Read these tasks directly with task_view. Use tasks_list only when additional related-task context is needed. Never update, complete, reassign, or comment on the control task. ${SCHEDULED_OUTPUT_PROTOCOL}${BRIEF_WORKSPACE_SUFFIX}`;
}

export type AgentRunDispatchResult =
  | { ok: true; agentTaskId: string }
  | { ok: false; reason: string; message: string };

export function createTaskDispatcher(
  env: Env,
  db: TenantDb,
  { actor, ...params }: { userId: string; actor?: AgentActor; agentId: string; responseLanguage?: string },
) {
  return (taskId: string, context?: string): Promise<AgentRunDispatchResult> => {
    const note = context?.trim();
    const brief = manualRunBrief(taskId) + (note
      ? `\n\nAssignment context:\n${clampChars(note, BRIEF_COMMENT_MAX_CHARS)}`
      : "");
    return startAgentExecutionRun(env, db, {
      ...params,
      taskId,
      brief,
      initiatedByUserId: actor?.kind === "member" ? actor.userId : undefined,
      delegatedAutomation: actor?.kind === "automation",
    });
  };
}

export async function readTaskAiMode(env: Env, db: TenantDb, taskId: string) {
  const [task] = await db
    .select({ energyLevel: tasks.energyLevel })
    .from(tasks)
    .where(eq(tasks.id, taskId))
    .limit(1);
  const level = normalizeAiMode(task?.energyLevel);
  return readAiProviderDefault(env, level) ? level : DEFAULT_AI_MODE;
}

export async function startAgentExecutionRun(
  env: Env,
  db: TenantDb,
  params: {
    userId: string;
    initiatedByUserId?: string;
    delegatedAutomation?: boolean;
    agentId: string;
    taskId: string;
    brief: string;
    triggerCommentId?: string | null;

    resumeAgentTaskId?: string | null;

    resumeAgentTaskStartedAt?: string | null;
    responseLanguage?: string;
    responseLanguageObservedAt?: number;

    scheduledAutomation?: boolean;

    quietScheduledAutomation?: boolean;
  },
): Promise<AgentRunDispatchResult> {
  const [agent, aiMode] = await Promise.all([
    agentService.getAgent(db, params.agentId),
    readTaskAiMode(env, db, params.taskId),
  ]);
  if (!agent || !agentService.agentIsRunnable(agent.botConfig)) {
    return {
      ok: false,
      reason: "agent_not_found",
      message: "Agent not found or not runnable",
    };
  }
  const binding = requireDispatchBinding(env, aiMode);
  if (!binding.ok) {
    return {
      ok: false,
      reason: "provider_not_configured",
      message: binding.body.error,
    };
  }
  await assertCanStartAi(env, params.userId, db, new Date(), aiMode);

  const result = await queueAgentTaskForTask(db, {
    taskId: params.taskId,
    agentId: params.agentId,
    triggerCommentId: params.triggerCommentId ?? null,
    resumeAgentTaskId: params.resumeAgentTaskId ?? null,
    resumeAgentTaskStartedAt: params.resumeAgentTaskStartedAt ?? null,
  });
  if (!result.ok) {
    return { ok: false, reason: result.reason, message: result.message };
  }

  const agentTaskId = result.taskId;
  if (params.initiatedByUserId)
    await setInitiatingUser(db, agentTaskId, params.initiatedByUserId);

  try {
    const stub = await getAgentByName(env.LiaoranTaskAgent, agentTaskId);
    await stub.startTask({
      dispatchId: params.triggerCommentId ?? undefined,
      userId: params.userId,
      initiatedByUserId: params.initiatedByUserId,
      delegatedAutomation: params.delegatedAutomation,
      agentId: params.agentId,
      agentTaskId,
      taskId: params.taskId,
      kind: "task",
      brief: params.brief,
      aiMode,
      provider: binding.provider,
      model: binding.model,
      responseLanguage: params.responseLanguage,
      responseLanguageObservedAt: params.responseLanguageObservedAt,
      scheduledAutomation: params.scheduledAutomation,
      quietScheduledAutomation: params.quietScheduledAutomation,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const reclaimed = await failAgentTaskIfPending(
      db,
      agentTaskId,
      `Agent dispatch failed: ${message}`,
    );
    log.warn("agent-dispatch", "startTask hand-off failed", {
      agentTaskId,
      taskId: params.taskId,
      agentId: params.agentId,
      reclaimed,
      error: message,
    });
    return {
      ok: false,
      reason: "dispatch_failed",
      message: "Agent dispatch failed; try again",
    };
  }

  return { ok: true, agentTaskId };
}
