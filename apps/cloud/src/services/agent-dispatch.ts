import { getAgentByName } from "agents";
import { requireDispatchBinding } from "../lib/ai-providers";
import { assertCanStartAi } from "../lib/billing/ai-usage";
import { errorMessage, log } from "../lib/log";
import type { UserDb } from "../lib/user-db";
import * as agentService from "./agent";
import { failAgentTaskIfPending } from "./agent-task";
import { countHumanTaskChangesSinceCursor } from "./task-changes";
import { queueAgentTaskForTask } from "./task-workflow";

/** Common tail of every execution brief — one copy so the trigger
 * paths (manual, comment, mention, scheduled) can't drift on it. */
export const BRIEF_WORKSPACE_SUFFIX =
  " The project workspace (if any) is already mounted as your file workspace.";

const SCHEDULED_OUTPUT_PROTOCOL =
  "OUTPUT RULE: plain final assistant text is not published as a task comment for this scheduled run. Put user-visible prose on the relevant task with task_comment only for a concrete new result, durable change, useful deliverable, newly actionable item or reply, real new risk or blocker, or essential clarification. If none exists, do not call task_comment or update_plan merely to report the check. After all tool work, emit exactly zero final assistant-text characters whether or not you posted an allowed comment. Do not emit whitespace, markup, punctuation, acknowledgements, summaries, or status phrases such as \"nothing changed\", \"nothing to report\", \"no human-side changes\", \"no action needed\", \"无变化\", \"无用户侧变化\", \"无需处理\", or \"安静结束\", or any paraphrase or translation.";

const BRIEF_COMMENT_MAX_CHARS = 2000;

function clampChars(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Brief for a comment-triggered dispatch, with the triggering comment
 * QUOTED INLINE: the terminal transcript then shows what woke the run,
 * and the agent can respond without a task_view round-trip first.
 * Pure — callers pass the comment text they already hold (null falls
 * back to the point-at-task_view wording). */
export function commentTriggeredBrief(params: {
  taskId: string;
  /** "mention": the comment @-mentioned this agent (hand-over). */
  trigger: "comment" | "mention";
  text: string | null;
}): string {
  const lead =
    params.trigger === "mention"
      ? `The user just mentioned you in a comment on task ${params.taskId}`
      : `The user just left a new comment on task ${params.taskId}`;
  const text = params.text?.trim();
  if (!text) {
    return `${lead}. Read it via task_view (returns recent comments) and respond.${BRIEF_WORKSPACE_SUFFIX}`;
  }
  const quoted = clampChars(text, BRIEF_COMMENT_MAX_CHARS);
  // The <user_comment> block is a display contract: terminals render
  // ONLY its contents as the user bubble (userBubbleDisplayText in
  // @liaoran/shared) — the envelope text is for the model.
  return `${lead}:\n\n<user_comment>\n${quoted}\n</user_comment>\n\nRespond via task_comment; earlier context is available through task_view.${BRIEF_WORKSPACE_SUFFIX}`;
}

/** Brief for a scheduled dispatch — the task's due time just arrived. */
export function scheduledTriggeredBrief(params: {
  taskId: string;
  triggerAt: string;
  now: Date;
  recurring: boolean;
  quietScheduledAutomation?: boolean;
}): string {
  // One copy of the timing sentence; only the label and instructions vary.
  const timing = `task ${params.taskId} just reached its scheduled time (${params.triggerAt}; it is now ${params.now.toISOString()})`;
  if (params.recurring && params.quietScheduledAutomation) {
    return `Scheduled automation run: recurring ${timing}. Read it with task_view and follow its instructions. Do not update, complete, or comment on the recurring control task; the scheduler advances it after this run. Put only a genuinely useful result or focused clarification on the relevant target task with task_comment. Complete this run after such a comment rather than waiting for a reply, and emit no duplicate closing summary. ${SCHEDULED_OUTPUT_PROTOCOL}${BRIEF_WORKSPACE_SUFFIX}`;
  }
  if (params.recurring) {
    return `Scheduled recurring run: ${timing}. Read it with task_view and follow its instructions. Do not mark it done via task_update; after this run completes, the scheduler advances it to the next occurrence. ${SCHEDULED_OUTPUT_PROTOCOL}${BRIEF_WORKSPACE_SUFFIX}`;
  }
  return `Scheduled run: ${timing}. Look it up with task_view, do the work, and mark it done via task_update when finished — or leave a comment explaining a real blocker. ${SCHEDULED_OUTPUT_PROTOCOL}${BRIEF_WORKSPACE_SUFFIX}`;
}

export type AgentRunDispatchResult =
  | { ok: true; agentTaskId: string }
  | { ok: false; reason: string; message: string };

/**
 * The full execution-run dispatch sequence — provider binding, billing
 * gate, agent lookup, agent_task queueing (which enforces the one-
 * active-run-per-task/agent invariants), and the LiaoranTaskAgent DO
 * kick-off. Shared by the manual run route and the scheduled dispatch
 * that fires when an agent-assigned task reaches its due time.
 *
 * Throws BillingLimitError so each caller keeps its own handling (the
 * route maps it to the canonical HTTP response; the scheduled path
 * falls back to a plain push reminder).
 */
export async function startAgentExecutionRun(
  env: Env,
  db: UserDb,
  params: {
    userId: string;
    agentId: string;
    taskId: string;
    brief: string;
    triggerCommentId?: string | null;
    /** Exact parked discussion row to continue, even if ownership changed. */
    resumeAgentTaskId?: string | null;
    /** startedAt value of the parked turn selected by the client. */
    resumeAgentTaskStartedAt?: string | null;
    responseLanguage?: string;
    responseLanguageObservedAt?: number;
    /** This dispatch came from a due-time automation occurrence. */
    scheduledAutomation?: boolean;
    /** A marked built-in task assistant: completion itself stays quiet;
     * explicit target-task writes/comments remain reviewable. */
    quietScheduledAutomation?: boolean;
  },
): Promise<AgentRunDispatchResult> {
  // One fetch covers both existence and runnability — human assignees
  // and unknown ids decline here, which the scheduled/mention callers
  // turn into their fallback paths. (getAgent, not getAgentUser: the
  // parsed botConfig is needed for the system prompt below.)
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

  // Best-effort incremental-feed hint: when the agent has a usable
  // task_changes cursor and something changed since its last completed
  // run, say so in the brief — one line that steers the model to the
  // cheap incremental read instead of a full re-scan. One DO round
  // trip; never blocks or fails the dispatch.
  const changed = await countHumanTaskChangesSinceCursor(
    db,
    params.agentId,
  ).catch((error) => {
    log.warn("agent-dispatch", "task_changes brief hint failed", {
      agentId: params.agentId,
      error: errorMessage(error),
    });
    return null;
  });
  const brief = changed
    ? `${params.brief}\n\n${changed} task(s) changed since your last completed run — call task_changes to see them before re-reading everything.`
    : params.brief;

  const stub = await getAgentByName(env.LiaoranTaskAgent, agentTaskId);
  try {
    await stub.startTask({
      dispatchId: params.triggerCommentId ?? undefined,
      userId: params.userId,
      agentId: params.agentId,
      agentTaskId,
      taskId: params.taskId,
      kind: "task",
      brief,
      provider: binding.provider,
      model: binding.model,
      systemPrompt: agent.botConfig?.systemPrompt ?? undefined,
      responseLanguage: params.responseLanguage,
      responseLanguageObservedAt: params.responseLanguageObservedAt,
      scheduledAutomation: params.scheduledAutomation,
      quietScheduledAutomation: params.quietScheduledAutomation,
    });
  } catch (error) {
    // The row was already queued; without this reclaim a failed DO
    // hand-off leaves it wedged at "pending" forever, holding the
    // task's single active-run slot so every retry gets declined
    // (there is no retry loop or expiry). Distinct from the
    // still-unexplained submission-drain wedge (d515b740): this is a
    // plainly failed RPC, so reclaiming destroys no evidence.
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
