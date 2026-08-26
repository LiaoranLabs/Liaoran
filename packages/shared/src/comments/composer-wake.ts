import { LIAORAN_PERSONA } from "../agent/display-name.ts";
import { agentRunAwaitsComment, findActiveAgentRun } from "../task-review.ts";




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

  commentAgent: A | undefined;

  parkedRun: boolean;

  resumeAgentTaskId: string | null;

  resumeAgentTaskStartedAt: string | null;

  handsOverTask: boolean;

  canTrigger: boolean;
}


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
