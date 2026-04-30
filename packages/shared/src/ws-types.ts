import type { Comment, Notification, Task } from "./schemas/index.js";

// Client → Server
export type WsClientMessage =
  | { type: "join"; projectId: string }
  | { type: "leave"; projectId: string };

// Server → Client
export type WsServerMessage =
  | { type: "task.created"; task: Task }
  | { type: "task.updated"; task: Partial<Task> & { id: string } }
  | {
      type: "task.updated.byAgent";
      taskId: string;
      agentId: string;
      agentTaskId?: string;
      changes: Record<string, { prev: unknown; next: unknown }>;
    }
  | { type: "task.moved"; taskId: string; projectId: string | null; sectionId: string | null; orderNum: number }
  | { type: "task.deleted"; taskId: string }
  | { type: "project.updated"; projectId: string }
  | { type: "comment.created"; comment: Comment }
  | { type: "notification"; notification: Notification }
  | { type: "agent.queued"; taskId: string; agentId: string }
  | { type: "agent.started"; taskId: string; agentId: string; agentTaskId: string }
  | { type: "agent.progress"; taskId: string; agentId: string; message: string }
  | { type: "agent.completed"; taskId: string; agentId: string; agentTaskId: string }
  | { type: "agent.failed"; taskId: string; agentId: string; error: string }
  | { type: "agent.log"; agentTaskId: string; taskId: string; agentId: string; log: { step: number; type: string; toolName?: string; args?: Record<string, unknown>; result?: string; text?: string; timestamp: string } };

export type WsMessage = WsClientMessage | WsServerMessage;
