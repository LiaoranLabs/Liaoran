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
import { getUserDb } from "../lib/user-db";
import * as agentService from "../services/agent";
import * as agentTaskService from "../services/agent-task";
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
      if (typeof existing.createdAt === "string") {
        return originalAppend(message, parentId);
      }
      return originalAppend(
        {
          ...message,
          metadata: { ...existing, createdAt: new Date().toISOString() },
        },
        parentId,
      );
    };
    return session;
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

    const model = await resolveModel(meta.provider, meta.model, db, this.env);

    // Bind to the project's shared R2 prefix when this run is attached
    // to a task in a project — so every agent on project P reads + writes
    // the same workspace. Last-writer-wins (no locking, no per-run fork).
    // The default class-field workspace (per-task scratch) stays in place
    // for project-less runs (gtd-inbox, gtd-review, ad-hoc).
    let workspacePrefix = `liaoran-task-agent/${this.name}`;
    if (meta.taskId) {
      const task = await taskService.getTask(db, meta.taskId);
      const projectId = task?.projectId ?? null;
      if (projectId) {
        workspacePrefix = `liaoran-projects/${projectId}`;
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
