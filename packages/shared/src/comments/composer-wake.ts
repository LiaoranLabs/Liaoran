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
  id: string;
  agentId: string;
  startedAt: string | null;
  status: string;
  kind: string;
}

export interface CommentComposerWake<A extends ComposerWakeAgent> {
  /** Who a posted comment would wake. A parked question keeps its
   * original agent/conversation; otherwise the current assignee wins,
   * with the workspace's Liaoran persona as the unassigned fallback. */
  commentAgent: A | undefined;
  /** The active run is parked in "discussion". */
  parkedRun: boolean;
  /** Exact parked row to resume. Null means this is a fresh dispatch. */
  resumeAgentTaskId: string | null;
  /** Generation token for the parked turn; prevents stale-reply ABA. */
  resumeAgentTaskStartedAt: string | null;
  /** A fresh fallback dispatch changes ownership to the selected agent. */
  handsOverTask: boolean;
  /** Post should ALSO fire the /run wake-up (with the new comment as
   * triggerCommentId). */
  canTrigger: boolean;
}

/** Extra /run body fields for the wake a posted comment fires: a parked
 * question resumes its exact conversation (with its generation token);
 * an advertised fallback hand-over claims the selected agent
 * server-side; an ordinary wake adds nothing. Shared so the dispatch
 * decision can't drift between the web and mobile composers. */
export function composerWakeRunOptions(
  wake: Pick<
    CommentComposerWake<ComposerWakeAgent>,
    "resumeAgentTaskId" | "resumeAgentTaskStartedAt" | "handsOverTask"
  >,
):
  | { resumeAgentTaskId: string; resumeAgentTaskStartedAt?: string }
  | { mode: "handover" }
  | Record<string, never> {
  if (wake.resumeAgentTaskId) {
    return {
      resumeAgentTaskId: wake.resumeAgentTaskId,
      ...(wake.resumeAgentTaskStartedAt
        ? { resumeAgentTaskStartedAt: wake.resumeAgentTaskStartedAt }
        : {}),
    };
  }
  return wake.handsOverTask ? { mode: "handover" } : {};
}

/** Name to advertise in the composer's hand-over hint, or null when the
 * post stays in the current conversation. A live mention of a different
 * agent wins; otherwise a fallback dispatch that changes ownership
 * names its wake target. */
export function composerHandOverName(
  wake: Pick<
    CommentComposerWake<ComposerWakeAgent>,
    "canTrigger" | "handsOverTask"
  >,
  names: { mentionName: string | null; commentAgentName: string },
): string | null {
  if (names.mentionName) return names.mentionName;
  return wake.canTrigger && wake.handsOverTask
    ? names.commentAgentName
    : null;
}

export function resolveCommentComposerWake<A extends ComposerWakeAgent>(options: {
  agents: readonly A[];
  assigneeId: string | null | undefined;
  agentTasks: readonly ComposerWakeRun[];
}): CommentComposerWake<A> {
  const activeRun = findActiveAgentRun(options.agentTasks);
  const parkedRun = !!activeRun && agentRunAwaitsComment(activeRun);
  const assigned = options.assigneeId
    ? options.agents.find((agent) => agent.id === options.assigneeId)
    : undefined;
  const commentAgent = parkedRun
    ? options.agents.find((agent) => agent.id === activeRun.agentId)
    : (assigned ??
      options.agents.find(
        (agent) => agent.botConfig?.persona === LIAORAN_PERSONA,
      ));
  // botConfig carries the AI_PROVIDER fallback for unset provider/model,
  // so this check matches what the server will accept.
  const bound = !!(
    commentAgent?.botConfig?.provider && commentAgent?.botConfig?.model
  );
  return {
    commentAgent,
    parkedRun,
    resumeAgentTaskId: parkedRun ? activeRun.id : null,
    resumeAgentTaskStartedAt: parkedRun ? activeRun.startedAt : null,
    handsOverTask:
      !parkedRun &&
      !!commentAgent &&
      commentAgent.id !== (options.assigneeId ?? null),
    canTrigger:
      !!commentAgent &&
      bound &&
      (!activeRun || (parkedRun && !!activeRun.startedAt)),
  };
}
