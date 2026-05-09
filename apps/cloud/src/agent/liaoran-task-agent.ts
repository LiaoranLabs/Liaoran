/**
 * LiaoranTaskAgent — per-`agent_task` Think DO. Mirrors Downy's
 * `ChildAgent` pattern: brief in via `startTask`, run a single Think
 * inference loop, write the outcome back to D1 via the agent_task
 * service, become inert.
 *
 * The DO is keyed by the `agent_task` UUID (so each run gets its own
 * Workspace + sqlite + transcript). The agent's identity (provider /
 * model / system prompt) is captured per-run in the `meta` blob —
 * subsequent turns (recovery, chat-again, etc.) re-resolve from that.
 */
import { Workspace } from "@cloudflare/shell";
import { Think } from "@cloudflare/think";
import type { LanguageModel, ToolSet, UIMessage } from "ai";
import { createWorkersAI } from "workers-ai-provider";

import { buildToolSet, type ToolDeps } from "../lib/agent-tools";
import { resolveModel } from "../lib/ai-providers";
import { broadcastToUser } from "../lib/broadcast";
import { type D1ManagerEnv, getD1Manager } from "../lib/d1-manager";
import { purgeR2Prefix } from "../lib/r2-purge";
import { getUserDb } from "../lib/user-db";
import * as agentService from "../services/agent";
import * as agentTaskService from "../services/agent-task";
import * as projectWorkspaceService from "../services/project-workspace";
import * as taskService from "../services/task";
import type { UserRoom } from "../user-room";

export interface LiaoranTaskAgentEnv extends D1ManagerEnv {
  liaoran_control: D1Database;
  liaoran_artifacts: R2Bucket;
  UserRoom: DurableObjectNamespace<UserRoom>;
  /** Workers AI binding — required for the workers-ai provider. */
  AI?: Ai;
}

export interface TaskMeta {
  userId: string;
  agentId: string;
  agentTaskId: string;
  /** GTD task this run is attached to, when any. */
  taskId: string | null;
  /** kind from agent_tasks (gtd-task-triage, gtd-inbox, gtd-review, etc.). */
  kind: string;
  /** Single user message that bootstraps the turn. */
  brief: string;
  provider: string;
  model: string;
  systemPrompt?: string;
  startedAt: number;
}

const META_KEY = "meta";

/**
 * Default model for fallback paths (recovery turns that bypass
 * `beforeTurn`). Resolved synchronously, so no per-user provider
 * settings — falls back to a Workers AI Llama 3.3.
 */
function fallbackModel(env: LiaoranTaskAgentEnv): LanguageModel {
  if (!env.AI) {
    throw new Error(
      "LiaoranTaskAgent fallback model requires the AI binding (workers-ai). " +
        "Configure a per-run provider via TaskMeta.provider/model so beforeTurn " +
        "can resolve a real model.",
    );
  }
  return createWorkersAI({ binding: env.AI }).chat(
    "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  );
}

// Mirror of @liaoran/shared's R2WorkspacePrefix regex. Legacy workspace
// rows from the local-first era hold filesystem paths (e.g. `/Users/...`)
// that would corrupt R2 keys if used as a prefix verbatim — gate them.
const R2_PREFIX_RE = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9._-]+)*$/;

function isSafeR2Prefix(path: string): boolean {
  if (path.length === 0 || path.length > 512) return false;
  if (!R2_PREFIX_RE.test(path)) return false;
  return !path.split("/").includes("..");
}

function extractAssistantText(message: UIMessage): string {
  return message.parts
    .flatMap((p) => (p.type === "text" ? [p.text] : []))
    .join("\n")
    .trim();
}

// Structural type — the agents experimental Session isn't re-exported
// from @cloudflare/think's public surface, but appendMessage's shape is
// stable. Local declaration avoids depending on the experimental import.
type AppendMessageFn = (
  message: UIMessage,
  parentId?: string | null,
) => Promise<void> | void;

export class LiaoranTaskAgent extends Think<LiaoranTaskAgentEnv> {
  // `r2Prefix` defaults to `name` and `name` accepts a thunk, so folding
  // the prefix into the thunk makes the whole workspace lazy. The class
  // field initializer must not read `this.name` synchronously — partyserver
  // throws if the DO is revived without idFromName()/getByName() (e.g. a
  // stale alarm from a prior dev session).
  override workspace = new Workspace({
    sql: this.ctx.storage.sql,
    r2: this.env.liaoran_artifacts,
    name: () => `liaoran-task-agent/${this.name}`,
  });

  override maxSteps = 50;

  // Recovery is opt-in; the single-turn pattern doesn't benefit from it
  // for now. Re-enable once we want resumable streams across hibernation.
  override chatRecovery = false;

  /**
   * Bake `metadata.createdAt` into every message at append time so the
   * persisted JSON carries it. Think's default `/get-messages` handler
   * then returns enriched messages with no per-request work — the
   * terminal feed reads metadata.createdAt directly.
   *
   * Session.getHistory only reprojects the `content` JSON column on
   * read, so SessionMessage.createdAt (set at write time on the row's
   * created_at column) is invisible to consumers. Setting it inside
   * the JSON instead means it round-trips for free.
   *
   * Messages persisted before this hook existed won't have a
   * timestamp; the web client falls back to its render-time stamp
   * cache for those.
   */
  override configureSession<S extends { appendMessage: AppendMessageFn }>(
    session: S,
  ): S {
    const originalAppend = session.appendMessage.bind(session);
    session.appendMessage = (message, parentId) => {
      const meta = (message as { metadata?: unknown }).metadata;
      const existing =
        meta && typeof meta === "object"
          ? (meta as Record<string, unknown>)
          : {};
      const stamped =
        typeof existing.createdAt === "string"
          ? message
          : {
              ...message,
              metadata: { ...existing, createdAt: new Date().toISOString() },
            };

      // Fire-and-forget: snapshot the first user message of an
      // agent-chat as the run's summary so the recent-runs list shows
      // a recognizable title (instead of a UUID prefix). setSummaryIfNull
      // is idempotent, so retries / later turns don't clobber it.
      if (stamped.role === "user") {
        void this.captureChatTitle(stamped).catch((err: unknown) => {
          console.warn("[LiaoranTaskAgent] captureChatTitle failed", err);
        });
      }

      return originalAppend(stamped, parentId);
    };
    return session;
  }

  /**
   * If this DO is running an agent-chat, set the agent_task summary to
   * the first user message text (truncated). No-op for non-chat kinds
   * and after a summary has been set once.
   */
  private async captureChatTitle(message: UIMessage) {
    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    if (!meta || meta.kind !== "agent-chat") return;

    const text = message.parts
      .flatMap((p) => (p.type === "text" ? [p.text] : []))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (!text) return;

    const title = text.length > 80 ? `${text.slice(0, 79).trimEnd()}…` : text;

    const d1 = getD1Manager(this.env);
    const db = await getUserDb(meta.userId, this.env.liaoran_control, d1);
    await agentTaskService.setSummaryIfNull(db, meta.agentTaskId, title);
  }

  /**
   * Synchronous fallback. The real per-turn model selection happens in
   * `beforeTurn` against the captured `TaskMeta`.
   */
  override getModel(): LanguageModel {
    return fallbackModel(this.env);
  }

  override getTools(): ToolSet {
    return {};
  }

  override async beforeTurn() {
    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    if (!meta) {
      throw new Error("LiaoranTaskAgent.beforeTurn ran before startTask");
    }

    const d1 = getD1Manager(this.env);
    const db = await getUserDb(meta.userId, this.env.liaoran_control, d1);

    // Recall path: if the user typed a follow-up into a previously
    // finished run (chat-again on a completed agent_task, or a stopped
    // run resuming), the DB row is still "completed"/"failed" with a
    // stale completed_at + error. Flip it back to running before the
    // turn so status badges, list filters, and other consumers see the
    // run as live again. agent.started broadcast prompts the WS-driven
    // cache invalidation to refetch.
    await agentTaskService.markAgentTaskRunning(db, meta.agentTaskId);
    await broadcastToUser(this.env.UserRoom, meta.userId, {
      type: "agent.started",
      agentId: meta.agentId,
      agentTaskId: meta.agentTaskId,
      taskId: meta.taskId,
    });

    const model = await resolveModel(meta.provider, meta.model, db, this.env);

    // Bind to the project's shared R2 prefix when this run is attached
    // to a task in a project — so every agent on project P reads + writes
    // the same workspace. Last-writer-wins (no locking, no per-run fork).
    // The default class-field workspace (per-task scratch) stays in place
    // for project-less runs (gtd-inbox, gtd-review, ad-hoc).
    //
    // Prefix source of truth: project_workspaces.path on the project's
    // default row. Legacy rows (and pre-rebuild filesystem paths like
    // `/Users/...`) won't pass `isSafeR2Prefix`, so we silently fall
    // back to the implicit `liaoran-projects/<projectId>` rather than
    // crashing R2 with an invalid key.
    let workspacePrefix = `liaoran-task-agent/${this.name}`;
    if (meta.taskId) {
      const task = await taskService.getTask(db, meta.taskId);
      const projectId = task?.projectId ?? null;
      if (projectId) {
        const ws = await projectWorkspaceService.getDefaultWorkspace(
          db,
          projectId,
        );
        const candidate = ws?.path ?? null;
        workspacePrefix =
          candidate && isSafeR2Prefix(candidate)
            ? candidate
            : `liaoran-projects/${projectId}`;
        this.workspace = new Workspace({
          sql: this.ctx.storage.sql,
          r2: this.env.liaoran_artifacts,
          r2Prefix: workspacePrefix,
          name: () => `project:${projectId}`,
        });
      }
    }
    console.log("[LiaoranTaskAgent] beforeTurn", {
      agentTaskId: meta.agentTaskId,
      taskId: meta.taskId,
      workspacePrefix,
    });

    const deps: ToolDeps = {
      db,
      workspace: this.workspace,
      userId: meta.userId,
      agentId: meta.agentId,
      agentTaskId: meta.agentTaskId,
      taskId: meta.taskId ?? undefined,
      agentTaskKind: meta.kind,
      requireExplicitTaskId: meta.taskId == null,
      broadcast: (event) => broadcastToUser(this.env.UserRoom, meta.userId, event),
    };

    // Honor the agent's per-tool allowlist from botConfig.tools. Empty
    // / missing array = no restriction (so agents created before the
    // gate landed don't lose access). Non-empty = strictly the listed
    // names are callable this turn (tools outside the list are still
    // *defined* via Think's auto-merge so the model knows they exist,
    // but `activeTools` keeps them un-callable).
    const agent = await agentService.getAgent(db, meta.agentId);
    const configuredTools = agent?.botConfig?.tools ?? [];
    const activeTools =
      configuredTools.length > 0 ? configuredTools : undefined;

    return {
      model,
      system:
        meta.systemPrompt ??
        "You are Liaoran, a GTD assistant for the user. Use the GTD tools to triage tasks, post comments, and update statuses. Be concise.",
      tools: buildToolSet(deps),
      ...(activeTools ? { activeTools } : {}),
    };
  }

  /**
   * RPC entry. Called by route handlers after they create the agent_task
   * row in D1. Stores the meta blob and kicks off a Think turn with the
   * brief as the first user message. Returns immediately; the run streams
   * in the background.
   */
  async startTask(input: Omit<TaskMeta, "startedAt">): Promise<{
    accepted: true;
  }> {
    const meta: TaskMeta = { ...input, startedAt: Date.now() };
    await this.ctx.storage.put(META_KEY, meta);
    console.log("[LiaoranTaskAgent] startTask", {
      agentTaskId: meta.agentTaskId,
      kind: meta.kind,
      taskId: meta.taskId,
    });

    // Fire-and-forget: saveMessages runs the full inference turn under
    // the hood. We don't await because the route's RPC needs to return
    // 201 immediately.
    void this.saveMessages([
      {
        id: crypto.randomUUID(),
        role: "user",
        parts: [{ type: "text", text: meta.brief }],
      },
    ]).catch((err: unknown) => {
      console.error("[LiaoranTaskAgent] saveMessages failed", {
        agentTaskId: meta.agentTaskId,
        error: err instanceof Error ? err.message : String(err),
      });
    });

    return { accepted: true };
  }

  /**
   * Sidebar "chat with agent" entry point. Same as startTask but with
   * no brief — the user's first WebSocket message becomes turn 1.
   * Stores the meta blob so beforeTurn can resolve provider/model/system
   * prompt when that first turn fires.
   */
  async startChat(
    input: Omit<TaskMeta, "startedAt" | "brief">,
  ): Promise<{ accepted: true }> {
    const meta: TaskMeta = { ...input, brief: "", startedAt: Date.now() };
    await this.ctx.storage.put(META_KEY, meta);
    console.log("[LiaoranTaskAgent] startChat", {
      agentTaskId: meta.agentTaskId,
      kind: meta.kind,
      agentId: meta.agentId,
    });
    return { accepted: true };
  }

  /**
   * RPC. Wipe everything this DO instance owns: workspace files (sql +
   * R2 spill), Think session messages, the meta blob — anything stored
   * via `ctx.storage`. Called by deleteProject / deleteAgent so we
   * don't leave orphan DO sqlite + R2 objects behind after the row is
   * gone from D1. Named `wipe` to avoid colliding with the Agent base
   * class's `destroy()` lifecycle hook (different return type would
   * break Think's contract). Cloudflare doesn't expose a "destroy DO"
   * API; the instance becomes inert once everything's wiped, eligible
   * for platform-side garbage collection.
   */
  async wipe(): Promise<{ wiped: true }> {
    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    console.log("[LiaoranTaskAgent] wipe", {
      agentTaskId: meta?.agentTaskId ?? this.name,
    });
    // Wipe workspace R2 spill before nuking the DO sqlite — once
    // ctx.storage is gone, the workspace's sql-tracked R2 keys are
    // unrecoverable. Best-effort: ignore failures so a partial purge
    // still lets the DO storage clear.
    try {
      const prefix = `liaoran-task-agent/${this.name}/`;
      await purgeR2Prefix(this.env.liaoran_artifacts, prefix);
    } catch (err) {
      console.warn("[LiaoranTaskAgent] wipe R2 purge failed", err);
    }
    await this.ctx.storage.deleteAll();
    return { wiped: true };
  }

  /**
   * Mark the agent_task row done (or failed) once the turn finishes.
   * The agent_task is the durable outcome record; the Think session
   * holds the live message tree for the terminal UI.
   */
  override async onChatResponse(result: {
    message: UIMessage;
    requestId: string;
    continuation: boolean;
    status: "completed" | "error" | "aborted";
    error?: string;
  }): Promise<void> {
    if (result.status === "aborted") return;

    const meta = await this.ctx.storage.get<TaskMeta>(META_KEY);
    if (!meta) return;

    const d1 = getD1Manager(this.env);
    const db = await getUserDb(meta.userId, this.env.liaoran_control, d1);

    if (result.status === "error") {
      await agentTaskService.failAgentTask(
        db,
        meta.agentTaskId,
        result.error ?? "unknown error",
      );
      console.warn("[LiaoranTaskAgent] turn errored", {
        agentTaskId: meta.agentTaskId,
        error: result.error,
      });
      await broadcastToUser(this.env.UserRoom, meta.userId, {
        type: "agent.failed",
        agentId: meta.agentId,
        agentTaskId: meta.agentTaskId,
        taskId: meta.taskId,
        error: result.error ?? "unknown error",
      });
      return;
    }

    const summary = extractAssistantText(result.message);

    // For agent-chat runs, a turn ending isn't the chat ending — the
    // agent has replied and the conversation is in flight. Park the
    // row in `discussion` so the badge reflects that state (instead
    // of keeping a stale "running") and so the chat lifecycle stays
    // clear: pending → running ↔ discussion (cycle per turn) →
    // completed (only when user ends the chat). Don't set
    // completed_at — findOpenChatForAgent gates on it, and the chat
    // is still open.
    if (meta.kind === "agent-chat") {
      await agentTaskService.markAgentTaskDiscussing(db, meta.agentTaskId);
      console.log("[LiaoranTaskAgent] chat turn finished", {
        agentTaskId: meta.agentTaskId,
        summaryLen: summary.length,
      });
      await broadcastToUser(this.env.UserRoom, meta.userId, {
        type: "agent.discussion",
        agentId: meta.agentId,
        agentTaskId: meta.agentTaskId,
      });
      return;
    }

    await agentTaskService.completeAgentTask(db, meta.agentTaskId, {
      summary: summary || undefined,
    });
    console.log("[LiaoranTaskAgent] turn completed", {
      agentTaskId: meta.agentTaskId,
      summaryLen: summary.length,
    });
    await broadcastToUser(this.env.UserRoom, meta.userId, {
      type: "agent.completed",
      agentId: meta.agentId,
      agentTaskId: meta.agentTaskId,
      taskId: meta.taskId,
    });
  }
}
