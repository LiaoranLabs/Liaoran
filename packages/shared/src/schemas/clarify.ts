export interface ClarifyRow {
  id: string;
  agentId: string;
  taskId: string;
  triggerCommentId: string | null;
  status: "pending" | "running" | "completed" | "failed";
  summary: string | null;
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  targetTaskTitle: string | null;
}
