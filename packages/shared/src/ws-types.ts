import type {
  Comment,
  CommentWithAuthor,
  Notification,
  Section,
  Task,
} from "./schemas/index";

// Client → Server
export type WsClientMessage =
  | { type: "join"; projectId: string }
  | { type: "leave"; projectId: string };

// Server → Client
export type WsServerMessage =
  // `generation` identifies the server sync_ops lineage; a client at the same
  // head can skip pulling only when the generation also matches.
  | { type: "sync.changed"; head: number; opCount: number; generation?: string }
  | { type: "task.created"; task: Task }
  | { type: "task.updated"; task: Partial<Task> & { id: string } }
  | {
      type: "task.moved";
      taskId: string;
      projectId: string | null;
      sectionId: string | null;
      orderNums?: Record<string, number> | null;
    }
  | { type: "task.deleted"; taskId: string }
  | { type: "section.created"; section: Section }
  | { type: "section.updated"; section: Partial<Section> & { id: string } }
  | { type: "project.updated"; projectId: string }
  | {
      // The one file-tree event. Fires for EVERY write in the user
      // workspace. Path is shell-native (the user and the agent see
      // the same path) — clients that care about a specific project's
      // tree filter on `/projects/<slug>/…` themselves, mapping slug
      // to projectId via the local project rows they already hold.
      type: "workspace.files-changed";
      path: string;
      changeType: "create" | "update" | "delete";
      entryType: "file" | "directory" | "symlink";
    }
  | { type: "comment.created"; comment: Comment | CommentWithAuthor }
  | { type: "comment.deleted"; taskId: string; commentId: string }
  | { type: "notification.created"; notification: Notification }
  | { type: "notification.read"; id: string }
  | { type: "notification.dismissed"; id: string }
  | { type: "notification.read-all"; count: number }
  | { type: "notification.dismissed-all"; count: number }
  | { type: "agent.queued"; taskId: string | null; agentId: string }
  | { type: "agent.started"; taskId: string | null; agentId: string; agentTaskId: string }
  | { type: "agent.progress"; taskId: string | null; agentId: string; message: string }
  | { type: "agent.completed"; taskId: string | null; agentId: string; agentTaskId: string }
  | { type: "agent.failed"; taskId: string | null; agentId: string; error: string; agentTaskId?: string }
  | { type: "agent.task-deleted"; taskId: string | null; agentId: string; agentTaskId: string }
  | { type: "agent.log"; agentTaskId: string; taskId: string; agentId: string; log: { step: number; type: string; toolName?: string; args?: Record<string, unknown>; result?: string; text?: string; timestamp: string } }
  // Sandbox Task Workbench live exec feed. The "sandbox." prefix
  // deliberately matches NO web query-invalidation prefix — these are
  // consumed only by the panel's live-output strip via
  // useWsSubscription (throttled + capped server-side).
  | { type: "sandbox.exec.chunk"; agentTaskId: string; stream: "stdout" | "stderr"; data: string }
  | { type: "sandbox.exec.done"; agentTaskId: string; exitCode: number | null };

export type WsMessage = WsClientMessage | WsServerMessage;
