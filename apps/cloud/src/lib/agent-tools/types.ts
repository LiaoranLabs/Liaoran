import type { Sandbox } from "@cloudflare/sandbox";
import type { Workspace } from "@cloudflare/shell";
import type { AgentTool } from "@mariozechner/pi-agent-core";
import type { TSchema } from "@sinclair/typebox";

export type ToolCategory =
  | "files"
  | "search"
  | "shell"
  | "gtd"
  | "memory"
  | "web"
  | "agent"
  | "code"
  | "browser";

/**
 * Per-run context that every cloud-side tool execute closure receives.
 *
 * Mirrors apps/server's ToolContext, slimmed for the cloud rebuild:
 * - `db` is a per-user drizzle client (D1) instead of a global handle
 * - `sandbox` is a `@cloudflare/sandbox` DurableObject stub used for
 *   shell/file primitives only — the agent loop runs in the worker
 * - `broadcast(event)` posts a `{type, ...}` event to the user's
 *   UserRoom so apps/web's React Query cache invalidates on the
 *   destructive ops the tool performs (task.updated, comment.created).
 */
export interface ToolCtx {
  // biome-ignore lint/suspicious/noExplicitAny: drizzle client; see services/project.ts
  db: any;
  sandbox: ReturnType<
    typeof import("@cloudflare/sandbox").getSandbox<Sandbox>
  >;
  /**
   * Per-agent persistent filesystem (DO sqlite for metadata, R2 for byte
   * spillover above 1.5 MB). file_read / file_write tools use this; shell
   * stays bound to the sandbox for stateless exec.
   */
  workspace: Workspace;
  userId: string;
  agentId: string;
  agentTaskId: string;
  /** GTD task this run is attached to, when any. */
  taskId?: string;
  /** kind from agent_tasks (used by liaoran flows for review-state stamping). */
  agentTaskKind?: string;
  /** When true, GTD tools that default to taskId require an explicit taskId. */
  requireExplicitTaskId?: boolean;
  projectId?: string;
  /** Default cwd for shell/file tools inside the sandbox. */
  workspaceDir: string;
  broadcast: (event: Record<string, unknown>) => Promise<void>;
}

/**
 * Cloud-side equivalent of LiaoranToolDef from apps/server.
 *
 * Each tool exports a small module with:
 *   - the typebox `parameters` schema
 *   - description / label / category / isReadOnly / prompt metadata
 *   - a `createExecute(ctx)` factory returning the AgentTool execute fn
 *
 * `buildAgentTools(ctx)` snaps these into AgentTool[] for the worker's
 * pi-agent-core Agent.
 */
export interface CloudToolDef<TParams extends TSchema = TSchema> {
  name: string;
  description: string;
  label: string;
  category: ToolCategory;
  parameters: TParams;
  isReadOnly: boolean;
  prompt?: string;
  createExecute: (ctx: ToolCtx) => AgentTool<TParams>["execute"];
}
