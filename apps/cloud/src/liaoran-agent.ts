import { type Sandbox, getSandbox } from "@cloudflare/sandbox";
import { Workspace } from "@cloudflare/shell";
import { DurableObject } from "cloudflare:workers";
import { type D1ManagerEnv, getD1Manager } from "./lib/d1-manager";
import { executeRun } from "./lib/run-driver";
import { getUserDb } from "./lib/user-db";
import type { UserRoom } from "./user-room";

// Per-AGENT lifecycle owner (B.2). One DO per (userId, agentId) pair —
// id = `${userId}:${agentId}`. The DO survives across runs; its storage
// holds the active run if any, and a pointer to the most recent
// completed run for quick lookup.
//
// Why per-agent instead of per-run (the previous AgentRun design)?
//   - State survives between runs. A future B.3 lands a Workspace bound
//     to this DO (each agent has a workspace); per-run DOs would have
//     to spin up a fresh workspace every time.
//   - Single-in-flight per agent is enforced by the DO's actor model
//     (one fetch/alarm at a time) plus the activeRun storage check.
//   - Future chat-session port (Think-style) sits naturally on this
//     DO with messages persisted in DO sqlite.
//
// What's still in D1: agent_tasks (durable run history), agents table
// (canonical agent registry, botConfig). The DO is the live layer.

export interface LiaoranAgentEnv extends D1ManagerEnv {
  LIAORAN_AGENT: DurableObjectNamespace<LiaoranAgent>;
  Sandbox: DurableObjectNamespace<Sandbox>;
  UserRoom: DurableObjectNamespace<UserRoom>;
  liaoran_control: D1Database;
  liaoran_artifacts: R2Bucket;
}

interface RunParams {
  agentTaskId: string;
  prompt: string;
  model?: string;
  systemPrompt?: string;
  resumeMessages?: unknown[];
  projectId?: string;
}

interface StartBody extends RunParams {
  userId: string;
  agentId: string;
}

interface ActiveRun {
  params: RunParams;
  userId: string;
  agentId: string;
  startedAt: number;
  cancelRequested: boolean;
}

const ACTIVE_RUN_KEY = "active_run";
const LAST_COMPLETED_KEY = "last_completed_agent_task_id";

// If activeRun is older than this, /start treats it as stalled and
// overrides. Catches deployments / DO recycles that left state behind.
const STALE_RUN_MS = 30 * 60_000;

export class LiaoranAgent extends DurableObject<LiaoranAgentEnv> {
  /**
   * Per-agent filesystem. Metadata in DO sqlite; bytes spill to R2 above
   * 1.5 MB. The R2 prefix is the DO id (so each agent gets its own
   * keyspace under `liaoran_artifacts`). Workspace replaces the previous
   * tarball pull/push pre/post-flight in run-driver.
   */
  workspace = new Workspace({
    sql: this.ctx.storage.sql,
    r2: this.env.liaoran_artifacts,
    r2Prefix: `agent-workspaces/${this.ctx.id.toString()}`,
    name: () => this.ctx.id.toString(),
  });

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/start" && request.method === "POST") {
      const body = (await request.json()) as StartBody;
      const existing = await this.ctx.storage.get<ActiveRun>(ACTIVE_RUN_KEY);
      if (existing && Date.now() - existing.startedAt < STALE_RUN_MS) {
        return new Response(
          JSON.stringify({
            error: "agent_busy",
            activeAgentTaskId: existing.params.agentTaskId,
          }),
          {
            status: 409,
            headers: { "content-type": "application/json" },
          },
        );
      }
      // No active run, or the previous one looks stalled — claim the slot.
      const { userId, agentId, ...params } = body;
      await this.ctx.storage.put<ActiveRun>(ACTIVE_RUN_KEY, {
        params,
        userId,
        agentId,
        startedAt: Date.now(),
        cancelRequested: false,
      });
      // Alarm runs the actual loop with a longer compute window.
      await this.ctx.storage.setAlarm(Date.now());
      return new Response(
        JSON.stringify({ ok: true, agentTaskId: params.agentTaskId }),
        {
          status: 202,
          headers: { "content-type": "application/json" },
        },
      );
    }

    if (url.pathname === "/cancel" && request.method === "POST") {
      const active = await this.ctx.storage.get<ActiveRun>(ACTIVE_RUN_KEY);
      if (active) {
        active.cancelRequested = true;
        await this.ctx.storage.put(ACTIVE_RUN_KEY, active);
        try {
          const sandbox = getSandbox(
            this.env.Sandbox,
            `run-${active.params.agentTaskId}`,
          );
          await sandbox.killAllProcesses();
        } catch {
          // Sandbox already torn down or no processes running.
        }
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    if (url.pathname === "/status" && request.method === "GET") {
      const active = await this.ctx.storage.get<ActiveRun>(ACTIVE_RUN_KEY);
      const lastCompleted = await this.ctx.storage.get<string>(
        LAST_COMPLETED_KEY,
      );
      return new Response(
        JSON.stringify({
          active: active ?? null,
          lastCompletedAgentTaskId: lastCompleted ?? null,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }

    return new Response("not found", { status: 404 });
  }

  async alarm(): Promise<void> {
    const active = await this.ctx.storage.get<ActiveRun>(ACTIVE_RUN_KEY);
    if (!active) return;
    if (active.cancelRequested) {
      // Cancel arrived before alarm fired; nothing to start.
      await this.ctx.storage.put(LAST_COMPLETED_KEY, active.params.agentTaskId);
      await this.ctx.storage.delete(ACTIVE_RUN_KEY);
      return;
    }

    // Resolve the user's per-user D1 → drizzle binding.
    const d1 = getD1Manager(this.env);
    const db = await getUserDb(active.userId, this.env.liaoran_control, d1);

    try {
      await executeRun(
        this.env.Sandbox,
        this.env.liaoran_artifacts,
        db,
        active.userId,
        active.params,
        {
          UserRoom: this.env.UserRoom,
          CF_ACCOUNT_ID: this.env.CF_ACCOUNT_ID,
          CF_API_TOKEN: this.env.CF_API_TOKEN,
        },
        this.workspace,
      );
    } catch (e) {
      // executeRun handles its own failure path (writes to agent_tasks);
      // log and move on so the DO doesn't crash-loop on the alarm.
      console.error("[LiaoranAgent] alarm failed:", e);
    } finally {
      await this.ctx.storage.put(LAST_COMPLETED_KEY, active.params.agentTaskId);
      await this.ctx.storage.delete(ACTIVE_RUN_KEY);
    }
  }
}
