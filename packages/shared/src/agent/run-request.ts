
export interface AgentRunRequestBody {
  taskId: string;

  triggerCommentId?: string;

  triggerCommentText?: string;

  resumeAgentTaskId?: string;

  resumeAgentTaskStartedAt?: string;

  mode?: "handover";
}
