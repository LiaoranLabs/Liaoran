import type { SandboxRunState, SandboxStartProgress } from "./agent/sandbox-tools";
import type {
  Comment,
  CommentWithAuthor,
  Section,
  Task,
} from "./schemas/index";

export type WsClientMessage =
  { type: "join"; projectId: string } | { type: "leave"; projectId: string };

export type WsServerMessage =
  | { type: "sync.changed"; head: number; opCount: number; generation?: string }
  | { type: "user.updated"; userId: string }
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
      type: "workspace.files-changed";
      path: string;
      changeType: "create" | "update" | "delete";
      entryType: "file" | "directory" | "symlink";
    }
  | { type: "workspace.file-share-changed"; path?: string }
  | { type: "comment.created"; comment: Comment | CommentWithAuthor }
  | { type: "comment.deleted"; taskId: string; commentId: string }
  | { type: "notification.changed" }
  | { type: "agent.queued"; taskId: string | null; agentId: string }
  | {
      type: "agent.started";
      taskId: string | null;
      agentId: string;
      agentTaskId: string;
    }
  | {
      type: "agent.progress";
      taskId: string | null;
      agentId: string;
      message: string;
    }
  | {
      type: "agent.completed";
      taskId: string | null;
      agentId: string;
      agentTaskId: string;
    }
  | {
      type: "agent.failed";
      taskId: string | null;
      agentId: string;
      error: string;
      agentTaskId?: string;
    }
  | {
      type: "agent.task-deleted";
      taskId: string | null;
      agentId: string;
      agentTaskId: string;
    }
  | {
      type: "agent.log";
      agentTaskId: string;
      taskId: string;
      agentId: string;
      log: {
        step: number;
        type: string;
        toolName?: string;
        args?: Record<string, unknown>;
        result?: string;
        text?: string;
        timestamp: string;
      };
    }
  | {
      type: "sandbox.exec.chunk";
      agentTaskId: string;
      stream: "stdout" | "stderr";
      data: string;
    }
  | { type: "sandbox.exec.done"; agentTaskId: string; exitCode: number | null }
  | { type: "sandbox.jobs-changed"; tenantId: string }
  | {
      type: "sandbox.status-changed";
      status: SandboxRunState;
      progress?: SandboxStartProgress;
    };
