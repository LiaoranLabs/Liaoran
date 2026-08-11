import { LIAORAN_PERSONA } from "../agent/display-name.ts";
import { agentRunAwaitsComment, findActiveAgentRun } from "../task-review.ts";

/**
 * THE comment-composer wake decision, shared by web and mobile.
 *
 * Contract with the server's comment dispatch (user-data):
 *  - pending/running runs are steered server-side (the comment joins
 *    the live conversation) — the client must NOT double-dispatch;
 *  - a run parked in "discussion" is WAITING for exactly this comment —
 *    the server does not steer it, so the CLIENT's /run wake-up is the
 *    only thing that resumes it;
 *  - no run: the client wake-up starts one.
 *
 * This lived as two hand-copied blocks and they drifted twice (mobile
 * missed the parked-run exception — replies to an agent's question went
 * silent; web missed the Liaoran fallback below). One resolver, two
 * thin call sites.
 */

/** Structural shapes both clients' rows already satisfy. */
export interface ComposerWakeAgent {
  id: string;
  botConfig?: {
    persona?: string | null;
    provider?: string | null;
    model?: string | null;
  } | null;
}

export interface ComposerWakeRun {
  status: string;
  kind: string;
}

export interface CommentComposerWake<A extends ComposerWakeAgent> {
  /** Who a posted comment would wake. Assignee first; otherwise the
   * workspace's Liaoran persona, so talking to the copilot works
   * anywhere. */
  commentAgent: A | undefined;
  /** The active run is parked in "discussion". */
  parkedRun: boolean;
  /** Post should ALSO fire the /run wake-up (with the new comment as
   * triggerCommentId). */
  canTrigger: boolean;
}

export function resolveCommentComposerWake<A extends ComposerWakeAgent>(options: {
  agents: readonly A[];
  assigneeId: string | null | undefined;
  agentTasks: readonly ComposerWakeRun[];
}): CommentComposerWake<A> {
  const assigned = options.assigneeId
    ? options.agents.find((agent) => agent.id === options.assigneeId)
    : undefined;
  const commentAgent =
    assigned ??
    options.agents.find(
      (agent) => agent.botConfig?.persona === LIAORAN_PERSONA,
    );
  // botConfig carries the AI_PROVIDER fallback for unset provider/model,
  // so this check matches what the server will accept.
  const bound = !!(
    commentAgent?.botConfig?.provider && commentAgent?.botConfig?.model
  );
  const activeRun = findActiveAgentRun(options.agentTasks);
  const parkedRun = !!activeRun && agentRunAwaitsComment(activeRun);
  return {
    commentAgent,
    parkedRun,
    canTrigger: !!commentAgent && bound && (!activeRun || parkedRun),
  };
}
