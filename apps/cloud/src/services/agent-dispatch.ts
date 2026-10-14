import { getAgentByName } from "agents";
import { SCHEDULED_RUN_FINISH_TOOL } from "../agent/scheduled-automation";
import type { TenantDb } from "../db";
import { requireDispatchBinding } from "../lib/ai-providers";
import { assertCanStartAi } from "../lib/billing/ai-usage";
import { log } from "../lib/log";
import * as agentService from "./agent";
import { failAgentTaskIfPending } from "./agent-task";
import { queueAgentTaskForTask } from "./task-workflow";

export const BRIEF_WORKSPACE_SUFFIX =
  " The project workspace (if any) is already mounted as your file workspace.";

const SCHEDULED_OUTPUT_PROTOCOL =
  `OUTPUT RULE: plain final assistant text is not published as a task comment for this scheduled run. Put user-visible prose on the relevant task with task_comment only for a concrete new result, durable change, useful deliverable, newly actionable item or reply, real new risk or blocker, or essential clarification. Never repeat a question or blocker you already posted that nobody has answered. If none exists, do not call task_comment or update_plan merely to report the check. After all tool work, call ${SCHEDULED_RUN_FINISH_TOOL} exactly once to end this occurrence and emit exactly zero final assistant-text characters whether or not you posted an allowed comment. Do not keep reading unchanged tasks to stay silent. Do not emit whitespace, markup, punctuation, acknowledgements, summaries, or status phrases such as "nothing changed", "nothing to report", "no human-side changes", "no action needed", "无变化", "无用户侧变化", "无需处理", or "安静结束", or any paraphrase or translation.`;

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
    return `Scheduled automation run: recurring ${timing}. Read it with task_view and follow its instructions. Do not update, complete, or comment on the recurring control task; the scheduler advances it after this run. Put only a genuinely useful result or focused clarification on the relevant target task with task_comment. Complete this run after such a comment rather than waiting for a reply, and emit no duplicate closing summary. ${SCHEDULED_OUTPUT_PROTOCOL}${BRIEF_WORKSPACE_SUFFIX}`;
  }
  if (params.recurring) {
    return `Scheduled recurring run: ${timing}. Read it with task_view and follow its instructions. Do not mark it done via task_update; after this run completes, the scheduler advances it to the next occurrence. ${SCHEDULED_OUTPUT_PROTOCOL}${BRIEF_WORKSPACE_SUFFIX}`;
  }
  return `Scheduled run: ${timing}. Read its description with task_view, do the work, and mark it done via task_update when finished — or leave a comment explaining a real blocker. ${SCHEDULED_OUTPUT_PROTOCOL}${BRIEF_WORKSPACE_SUFFIX}`;
}

export type AgentRunDispatchResult =
  | { ok: true; agentTaskId: string }
  | { ok: false; reason: string; message: string };

export async function startAgentExecutionRun(
  env: Env,
  db: TenantDb,
  params: {
    userId: string;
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
  const agent = await agentService.getAgent(db, params.agentId);
  if (!agent || !agentService.agentIsRunnable(agent.botConfig)) {
    return {
      ok: false,
      reason: "agent_not_found",
      message: "Agent not found or not runnable",
    };
  }
  const binding = requireDispatchBinding(env);
  if (!binding.ok) {
    return {
      ok: false,
      reason: "provider_not_configured",
      message: binding.body.error,
    };
  }
  await assertCanStartAi(env, params.userId, db);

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

  const stub = await getAgentByName(env.LiaoranTaskAgent, agentTaskId);
  try {
    await stub.startTask({
      dispatchId: params.triggerCommentId ?? undefined,
      userId: params.userId,
      agentId: params.agentId,
      agentTaskId,
      taskId: params.taskId,
      kind: "task",
      brief: params.brief,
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
