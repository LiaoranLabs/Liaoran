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

  resumeAgentTaskId: string | null;

  resumeAgentTaskStartedAt: string | null;

  canTrigger: boolean;
}


export function composerWakeRunOptions(
  wake: Pick<
    CommentComposerWake<ComposerWakeAgent>,
    "resumeAgentTaskId" | "resumeAgentTaskStartedAt"
  >,
):
  | { resumeAgentTaskId: string; resumeAgentTaskStartedAt?: string }
  | Record<string, never> {
  if (wake.resumeAgentTaskId) {
    return {
      resumeAgentTaskId: wake.resumeAgentTaskId,
      ...(wake.resumeAgentTaskStartedAt
        ? { resumeAgentTaskStartedAt: wake.resumeAgentTaskStartedAt }
        : {}),
    };
  }
  return {};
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
    resumeAgentTaskId: parkedRun ? activeRun.id : null,
    resumeAgentTaskStartedAt: parkedRun ? activeRun.startedAt : null,
    canTrigger:
      !!commentAgent &&
      bound &&
      (!activeRun || (parkedRun && !!activeRun.startedAt)),
  };
}
