import type { ControlDatabase } from "../control-db";
import type { Workspace } from "@cloudflare/shell";
import type { createExecuteTool } from "@cloudflare/think/tools/execute";
import type { ToolSet } from "ai";
import type { PostedTaskComment } from "../../services/agent-question-settlement";
import type { UserDb } from "../user-db";

export interface ToolDeps {
  db: UserDb;
  billingEnv: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">;
  controlDb: ControlDatabase;
  workspace: Workspace;
  userId: string;

  userName: string | null;
  agentId: string;

  agentName: string | null;
  agentTaskId: string;

  taskId?: string;

  recurringTaskScopeId?: string;

  agentTaskKind?: string;

  requireExplicitTaskId?: boolean;

  blockedCommentTaskId?: string;
  projectId?: string;
  broadcast: (event: Record<string, unknown>) => Promise<void>;

  braveSearchApiKey: string | null;

  noteCommentIntent?: (comment: PostedTaskComment) => void | Promise<void>;

  linkCommentsToRun?: boolean;

  codemode?: {
    host: Parameters<typeof createExecuteTool>[0];
    sandboxTools: ToolSet;
  };

  skillTools?: ToolSet;

  sandbox?: SandboxExecDeps | { blockedReason: string };
}

export interface SandboxExecDeps {
  getExec: () => Promise<{
    execStream(
      cmd: string,
      opts?: { cwd?: string; timeout?: number },
    ): Promise<ReadableStream<Uint8Array>>;
  }>;

  getPreviewUrl: (port: number) => Promise<string>;

  startServer: (input: {
    command: string;
    cwd?: string;
    port: number;
    readyTimeoutMs: number;
  }) => Promise<StartServerResult>;

  copyFromWorkspace: (input: {
    src: string;
    dest: string;
  }) => Promise<{ copied: Array<{ dest: string; size: number }> }>;

  copyToWorkspace: (input: {
    src: string;
    dest: string;
  }) => Promise<{ dest: string; size: number }>;
}

export interface StartServerResult {
  processId: string;

  status: string;

  ready: boolean;

  logsTail: string;
}
