import type { Workspace } from "@cloudflare/computer";
import type { ThinkWorkspace } from "@cloudflare/think";
import type { WorkspaceFileAccess } from "../../agent/workspace-files";
import type { Tool, ToolSet } from "ai";
import type { WebSearchSource } from "agents/websearch";
import type { PostgresBinding, TenantDb } from "../../db";
import type { PostedTaskComment } from "../../services/agent-question-settlement";
import type { AgentRunDispatchResult } from "../../services/agent-dispatch";

export interface ToolDeps {
  db: TenantDb;
  billingEnv: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">;
  postgres: PostgresBinding;
  workspace: WorkspaceFileAccess;
  nativeWorkspace?: ThinkWorkspace;
  userId: string;
  actorUserId?: string;

  userName: string | null;
  userTimezone?: string | null;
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

  webSearch: WebSearchSource | null;
  dispatchTask: (
    taskId: string,
    context?: string,
  ) => Promise<AgentRunDispatchResult>;

  noteCommentIntent?: (comment: PostedTaskComment) => void | Promise<void>;

  linkCommentsToRun?: boolean;

  codemode?: {
    runtime: Workspace["runtime"];
    tools: ToolSet;
  };

  skillTools?: ToolSet;
  browser?: Tool;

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
}

export interface StartServerResult {
  processId: string;

  status: string;

  ready: boolean;

  logsTail: string;
}
