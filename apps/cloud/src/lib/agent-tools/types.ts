import type { Workspace } from "@cloudflare/shell";
import type { createExecuteTool } from "@cloudflare/think/tools/execute";
import type { ToolSet } from "ai";
import type { PostedTaskComment } from "../../services/agent-question-settlement";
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
 *   UserData WebSocket so apps/web's React Query cache invalidates on
 *   the destructive ops the tool performs (task.updated, comment.created).
 */
export interface ToolDeps {
  db: UserDb;
  billingEnv: Pick<Env, "BILLING_PLAN_QUOTAS_JSON">;
  controlDb: D1Database;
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
  /** A quiet recurring coordinator may produce value on target tasks, but
   * must never narrate its own no-op/progress state on the control task. */
  blockedCommentTaskId?: string;
  projectId?: string;
  broadcast: (event: Record<string, unknown>) => Promise<void>;
  /**
   * Brave Search API subscription token, read from the
   * `BRAVE_SEARCH_API_KEY` server secret. Null when the secret is
   * unset — the `web_search` tool reports a clear error in that case
   * instead of crashing the run.
   */
  braveSearchApiKey: string | null;
  /** Persisted before task_comment writes its row. Settlement verifies
   * the commentId against D1, closing the crash window between the
   * comment INSERT and the tool's remaining broadcasts/notifications. */
  noteCommentIntent?: (comment: PostedTaskComment) => void | Promise<void>;
  /**
   * When false, task_comment's comment ROW skips the agent_task_id
   * run link (review stamp and broadcasts still fire off agentTaskId).
   * Sub-agents set this: a run-linked child comment would trip
   * postSummaryCommentOnce's "the run already commented" dedup and
   * swallow the parent's own closing question — the run then parks in
   * discussion with a question the user never sees. Default = linked.
   */
  linkCommentsToRun?: boolean;
  /**
   * Codemode context for the `execute_code` builder: the hosting agent
   * (Dynamic Workers / facet plumbing) plus the entitlement-filtered
   * tool set injected into the sandbox as `tools.*`. Absent — e.g. no
   * LOADER binding, or a consumer that can't host codemode like the
   * sub-agent — the builder returns null and the tool is skipped.
   */
  codemode?: {
    host: Parameters<typeof createExecuteTool>[0];
    sandboxTools: ToolSet;
  };
  /**
   * Think-constructed skill tool instances (activate_skill /
   * read_skill_resource / run_skill_script) for the skill builders to
   * re-bind through our model-output contract — the registry can't
   * construct these itself (Think builds them from its skill catalog).
   * Absent, the skill tools are skipped.
   */
  skillTools?: ToolSet;
  /**
   * Sandbox Task Workbench surface for the sandbox-tool builders.
   * Present when env.Sandbox exists and the agent's allowlist doesn't
   * exclude "sandbox" (default-enabled — empty means all tools; a
   * narrowed list opts out by omission). Absent, the builders return
   * null and the names are skipped.
   *
   * The `blockedReason` variant registers the tools as stubs returning
   * the reason as data — used for PROJECTLESS runs (no general
   * workbench exists). Project-bound runs get real deps and
   * auto-provision the container on the first tool call.
   */
  sandbox?: SandboxExecDeps | { blockedReason: string };
}

export interface SandboxExecDeps {
  /** Per-run exec surface (session `agent-<agentTaskId>`). */
  getExec: () => Promise<{
    execStream(
      cmd: string,
      opts?: { cwd?: string; timeout?: number },
    ): Promise<ReadableStream<Uint8Array>>;
  }>;
  /** Temporary public *.trycloudflare.com URL for a container port
   * (SDK quick tunnel; idempotent per port until restart). */
  getPreviewUrl: (port: number) => Promise<string>;
  /** Start a long-running process (dev server / watcher) as a managed
   * background process — returns immediately with a handle instead of
   * blocking like exec's streamed foreground run. Optionally waits for
   * `port` to accept TCP connections so the caller can expose it
   * without racing an un-booted server. */
  startServer: (input: {
    command: string;
    cwd?: string;
    port: number;
    readyTimeoutMs: number;
  }) => Promise<StartServerResult>;
  /** Copy a workspace file (or directory, capped file count) into the
   * container, streamed per file (workspace R2 → DO → container).
   * Throws on a missing src, a dest outside /workspace, or a directory
   * over the file cap. */
  copyFromWorkspace: (input: {
    src: string;
    dest: string;
  }) => Promise<{ copied: Array<{ dest: string; size: number }> }>;
  /** Copy ONE container file back into the workspace (container → DO →
   * R2, streamed; quota-checked by writeFileStream). File-only — the
   * SDK read errors on directories. Throws on a missing src or a src
   * outside /workspace. attach_to_task never takes sandbox paths —
   * this copy-first flow is the ONLY way a container artifact becomes
   * attachable. */
  copyToWorkspace: (input: {
    src: string;
    dest: string;
  }) => Promise<{ dest: string; size: number }>;
}

export interface StartServerResult {
  /** SDK process id — pass to future kill/log calls. */
  processId: string;
  /** Refreshed process status ('running' | 'failed' | …). */
  status: string;
  /** True when `port` accepted a connection within the timeout. */
  ready: boolean;
  /** Tail of the process's stdout+stderr for the model to inspect. */
  logsTail: string;
}
