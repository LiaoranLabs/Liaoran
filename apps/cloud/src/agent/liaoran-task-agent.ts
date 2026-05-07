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
import * as agentTaskService from "../services/agent-task";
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

export class LiaoranTaskAgent extends Think<LiaoranTaskAgentEnv> {
  override workspace = new Workspace({
    sql: this.ctx.storage.sql,
    r2: this.env.liaoran_artifacts,
    r2Prefix: `liaoran-task-agent/${this.name}`,
    name: () => this.name,
  });

  override maxSteps = 50;

  // Recovery is opt-in; the single-turn pattern doesn't benefit from it
  // for now. Re-enable once we want resumable streams across hibernation.
  override chatRecovery = false;

  override async onStart(): Promise<void> {
    await super.onStart();
    // Think installs its /get-messages handler inside onStart (via
    // _setupProtocolHandlers), so wrapping in the constructor would be
    // a no-op — Think would overwrite our wrapper afterwards. Wrap
    // here, after super, so this is the outermost layer.
    //
    // The default returns `Response.json(this.messages)` — UIMessages
    // without any timestamps. Our wrapper enriches each with the row's
    // created_at under metadata, which the terminal feed prefers over
    // its render-time stamp cache when replaying a finished run.
    const baseOnRequest = this.onRequest.bind(this);
    this.onRequest = async (request: Request): Promise<Response> => {
      const url = new URL(request.url);
      if (
        url.pathname === "/get-messages" ||
        url.pathname.endsWith("/get-messages")
      ) {
        return this.#getMessagesWithTimestamps();
      }
      return baseOnRequest(request);
    };
  }

  async #getMessagesWithTimestamps(): Promise<Response> {
    // session is created inside Think's onStart, so it can be undefined
    // if this fires before the first hook ran. Empty array is the right
    // fallback — Think's default would return [] from the same getter.
    const history = this.session?.getHistory() ?? [];
    if (history.length === 0) return Response.json(history);

    // Session.appendMessage writes the row with created_at =
    // CURRENT_TIMESTAMP, but Session.getHistory only re-projects the
    // `content` JSON column — the persisted timestamp is dropped on
    // read. Pull it back ourselves from assistant_messages and join by
    // id. sessionId defaults to "" but Think may override; read from
    // session in case.
    const sessionId =
      (this.session as { sessionId?: string } | undefined)?.sessionId ?? "";
    const createdAtById = new Map<string, string>();
    for (const row of this.ctx.storage.sql.exec<{
      id: string;
      created_at: string;
    }>(
      "SELECT id, created_at FROM assistant_messages WHERE session_id = ?",
      sessionId,
    )) {
      // sqlite CURRENT_TIMESTAMP returns "YYYY-MM-DD HH:MM:SS" in UTC.
      const iso = new Date(`${row.created_at.replace(" ", "T")}Z`);
      if (!Number.isNaN(iso.getTime())) {
        createdAtById.set(row.id, iso.toISOString());
      }
    }

    const enriched = history.map((message) => {
      const createdAt = createdAtById.get(message.id);
      if (!createdAt) return message;
      const meta = (message as { metadata?: unknown }).metadata;
      const existing =
        meta && typeof meta === "object"
          ? (meta as Record<string, unknown>)
          : {};
      return { ...message, metadata: { ...existing, createdAt } };
    });
    return Response.json(enriched);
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

    return {
      model,
      system:
        meta.systemPrompt ??
        "You are Liaoran, a GTD assistant for the user. Use the GTD tools to triage tasks, post comments, and update statuses. Be concise.",
      tools: buildToolSet(deps),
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
  }
}
