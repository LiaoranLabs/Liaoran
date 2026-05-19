import type { Comment, CommentWithAuthor, Notification, Task } from "./schemas/index";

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
      // Generic file-tree event from UserWorkspace.onChange. Fires
      // for EVERY write in the user workspace. Project paths
      // (`/projects/<projectId>/…`) ALSO emit `project.files-changed`
      // above with the project-scoped payload; this generic event is
      // what the agent-terminal file-tree subscribes to.
      type: "workspace.files-changed";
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
