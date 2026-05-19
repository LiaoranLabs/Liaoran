import type { Workspace } from "@cloudflare/shell";
import type { UserDb } from "../user-db";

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
  db: UserDb;
  workspace: Workspace;
  userId: string;
  /** Display name of the workspace owner (the human user). Resolved
   *  once from the control DB at run start so tools that surface
   *  comment authors can show a human name instead of the bare UUID.
   *  Null only if the control DB lookup failed. */
  userName: string | null;
  agentId: string;
  /** Display name of the agent (its `agent.name`), resolved once at
   *  run start. Used by tools that stamp provenance (e.g.
   *  `attach_to_task`) so the snapshot survives a later rename. Null
   *  only when the lookup failed. */
  agentName: string | null;
  agentTaskId: string;
  /** GTD task this run is attached to, when any. */
  taskId?: string;
  /** kind from agent_tasks (used by liaoran flows for review-state stamping). */
  agentTaskKind?: string;
  /** When true, GTD tools that default to taskId require an explicit taskId. */
  requireExplicitTaskId?: boolean;
  projectId?: string;
  broadcast: (event: Record<string, unknown>) => Promise<void>;
  /**
   * Cross-turn workspace binding state. Lives in the DO's storage
   * (`meta.currentWorkspaceProjectId`); the DO injects accessors here
   * so tools stay agnostic to where the state is held. set_workspace
   * mutates it; beforeTurn reads it to pick which project's
   * ProjectWorkspace DO `this.workspace` should point at next turn.
   */
  workspaceBinding?: {
    get(): Promise<string | null>;
    set(projectId: string | null): Promise<void>;
  };
  /**
   * Brave Search API subscription token, read from the
   * `BRAVE_SEARCH_API_KEY` server secret. Null when the secret is
   * unset — the `web_search` tool reports a clear error in that case
   * instead of crashing the run.
   */
  braveSearchApiKey: string | null;
}
