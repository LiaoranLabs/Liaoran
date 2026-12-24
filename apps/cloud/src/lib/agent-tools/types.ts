import type { Workspace } from "@cloudflare/computer";
import type { ThinkWorkspace } from "@cloudflare/think";
import type { WorkspaceFileAccess } from "../../agent/workspace-files";
import type { ToolSet } from "ai";
import type { BrowserTool } from "agents/browser/ai-sdk";
import type { WebSearchSource } from "agents/websearch";
import type { PostgresBinding, TenantDb } from "../../db";
import type { PostedTaskComment } from "../../services/agent-question-settlement";
import type { AgentRunDispatchResult } from "../../services/agent-dispatch";
import type { SandboxExecOptions } from "../../agent/sandbox/exec";
import type { SandboxCommandJob } from "../../agent/sandbox/command-job";
import type { SandboxJobSummary } from "@liaoran/shared/agent/sandbox-tools";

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
  browser?: BrowserTool;

  sandbox?: SandboxExecDeps | { blockedReason: string };
}

export interface SandboxExecDeps {
  getExec: () => Promise<{
    execStream(
      cmd: string,
      opts: SandboxExecOptions,
    ): Promise<ReadableStream<Uint8Array>>;
  }>;

  jobs: {
    get: (id: string, cancel?: boolean) => Promise<SandboxCommandJob | null>;
    list: () => Promise<SandboxJobSummary[]>;
    watch: (id: string) => Promise<void>;
  };

  getPreviewUrl: (port: number) => Promise<string>;

  startServer: (input: {
    agentTaskId: string;
    command: string;
    cwd?: string;
    port: number;
    readyTimeoutMs: number;
  }) => Promise<StartServerResult>;
}

export interface StartServerResult {
  processId: string;
  jobId?: string;

  status: string;

  ready: boolean;

  logsTail: string;
}
