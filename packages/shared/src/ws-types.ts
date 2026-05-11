import type { Comment, CommentWithAuthor, Notification, Task } from "./schemas/index.js";

// Client → Server
export type WsClientMessage =
  | { type: "join"; projectId: string }
  | { type: "leave"; projectId: string };

// Server → Client
export type WsServerMessage =
  | { type: "task.created"; task: Task }
  | { type: "task.updated"; task: Partial<Task> & { id: string } }
  | { type: "task.moved"; taskId: string; projectId: string | null; sectionId: string | null; orderNum: number }
  | { type: "task.deleted"; taskId: string }
  | { type: "project.updated"; projectId: string }
  | {
      type: "project.files-changed";
      projectId: string;
      path: string;
      changeType: "create" | "update" | "delete";
      entryType: "file" | "directory" | "symlink";
    }
  | {
      // Per-task scratch workspace events for the agent terminal's
      // file tree. Project-bound runs share the project workspace and
      // already get live refresh via `project.files-changed`; this
      // event only fires for the agent_task's own fallback scratch.
      type: "agent-task.files-changed";
      agentTaskId: string;
      path: string;
      changeType: "create" | "update" | "delete";
      entryType: "file" | "directory" | "symlink";
    }
  | { type: "comment.created"; comment: Comment | CommentWithAuthor }
  | { type: "comment.deleted"; taskId: string; commentId: string }
  | { type: "notification"; notification: Notification }
  | { type: "agent.queued"; taskId: string | null; agentId: string }
  | { type: "agent.started"; taskId: string | null; agentId: string; agentTaskId: string }
  | { type: "agent.progress"; taskId: string | null; agentId: string; message: string }
  | { type: "agent.completed"; taskId: string | null; agentId: string; agentTaskId: string }
  | { type: "agent.failed"; taskId: string | null; agentId: string; error: string; agentTaskId?: string }
  | { type: "agent.task-deleted"; taskId: string | null; agentId: string; agentTaskId: string }
  | { type: "agent.log"; agentTaskId: string; taskId: string; agentId: string; log: { step: number; type: string; toolName?: string; args?: Record<string, unknown>; result?: string; text?: string; timestamp: string } };

export type WsMessage = WsClientMessage | WsServerMessage;
