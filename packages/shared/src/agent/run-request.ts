/**
 * Wire body of POST /agents/:id/run — ONE declaration shared by the
 * web/mobile run mutations and the route's parser, so adding a field
 * is a single edit instead of three silently-driftable copies.
 */
export interface AgentRunRequestBody {
  taskId: string;
  /** Comment that triggered this wake. */
  triggerCommentId?: string;
  /** Local-first comments may not have reached the server yet. */
  triggerCommentText?: string;
  /** Exact parked discussion row whose transcript should continue. */
  resumeAgentTaskId?: string;
  /** Generation token paired with resumeAgentTaskId. */
  resumeAgentTaskStartedAt?: string;
  /** "handover": the route claims the assignee server-side before
   * queueing, so the ownership gate can't race the sync push. */
  mode?: "handover";
}
