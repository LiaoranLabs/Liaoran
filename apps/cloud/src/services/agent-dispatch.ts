import { getAgentByName } from "agents";
import { requireDispatchBinding } from "../lib/ai-providers";
import { assertCanStartAi } from "../lib/billing/ai-usage";
import type { UserDb } from "../lib/user-db";
import * as agentService from "./agent";
import { queueAgentTaskForTask } from "./task-workflow";

/** Common tail of every execution brief — one copy so the trigger
 * paths (manual, comment, mention, scheduled) can't drift on it. */
export const BRIEF_WORKSPACE_SUFFIX =
  " The project workspace (if any) is already mounted as your file workspace.";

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
    responseLanguage?: string;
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
  });
  if (!result.ok) {
    return { ok: false, reason: result.reason, message: result.message };
  }

  const agentTaskId = result.taskId;
  const stub = await getAgentByName(env.LiaoranTaskAgent, agentTaskId);
  await stub.startTask({
    dispatchId: params.triggerCommentId ?? undefined,
    userId: params.userId,
    agentId: params.agentId,
    agentTaskId,
    taskId: params.taskId,
    kind: "execution",
    brief: params.brief,
    provider: binding.provider,
    model: binding.model,
    systemPrompt: agent.botConfig?.systemPrompt ?? undefined,
    responseLanguage: params.responseLanguage,
  });

  return { ok: true, agentTaskId };
}
