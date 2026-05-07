import type { Workspace } from "@cloudflare/shell";

/**
 * Per-run dependencies every cloud-side tool factory closes over.
 *
 * Tools are AI SDK `tool({ inputSchema, execute })` instances built by
 * factory functions in this directory. The factory captures `deps` once
 * and returns a `tool()` whose `execute` is a closure over the
 * captured deps.
 *
 * - `db` — per-user drizzle client (D1).
 * - `workspace` — per-agent persistent filesystem (DO sqlite + R2 spill).
 *   Workspace file tools are auto-registered by Think off `this.workspace`,
 *   so individual tools here only need `workspace` if they reach beyond
 *   the auto-registered surface.
 * - `broadcast(event)` — push a `{type, ...}` event to the user's
 *   UserRoom WebSocket so apps/web's React Query cache invalidates on
 *   the destructive ops the tool performs (task.updated, comment.created).
 */
export interface ToolDeps {
  // biome-ignore lint/suspicious/noExplicitAny: drizzle client; see services/project.ts
  db: any;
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
  broadcast: (event: Record<string, unknown>) => Promise<void>;
}
