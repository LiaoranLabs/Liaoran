import { type Sandbox, getSandbox } from "@cloudflare/sandbox";
import { DurableObject } from "cloudflare:workers";
import { type D1ManagerEnv, getD1Manager } from "./lib/d1-manager";
import { executeRun } from "./lib/run-driver";
import { getUserDb } from "./lib/user-db";
import type { UserRoom } from "./user-room";

// Per-run lifecycle owner. Replaces the previous
// ctx.waitUntil(executeRun(...)) pattern at the route layer.
//
// Why a DO?
//   - waitUntil caps additional Worker lifetime at ~30s; a Liaoran
//     run is multi-minute. The DO's alarm() handler runs with its own
//     compute budget so the loop can finish.
//   - Persistent storage holds run state (params + cancel flag) so a
//     /cancel arriving mid-run can flip a bit the inner loop will
//     observe in B.2 (today the only honored cancellation is a
//     sandbox.killAllProcesses(); the flag is set so future readers
//     don't need a second wire-up).
//   - DO id == agentTaskId enforces single-in-flight per run trivially:
//     a second /start to the same DO id reuses the same actor.
//
// The route returns 202 immediately after POSTing /start; alarm()
// schedules itself for "now" and the actual executeRun() runs there.

export interface AgentRunEnv extends D1ManagerEnv {
  AGENT_RUN: DurableObjectNamespace<AgentRun>;
  Sandbox: DurableObjectNamespace<Sandbox>;
  UserRoom: DurableObjectNamespace<UserRoom>;
  liaoran_control: D1Database;
  liaoran_artifacts: R2Bucket;
}

interface StartParams {
  userId: string;
  agentTaskId: string;
  prompt: string;
  model?: string;
  systemPrompt?: string;
  resumeMessages?: unknown[];
  projectId?: string;
}

interface StoredState {
  params: StartParams;
  startedAt: number;
  cancelRequested: boolean;
}

export class AgentRun extends DurableObject<AgentRunEnv> {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/start" && request.method === "POST") {
      const params = (await request.json()) as StartParams;
      await this.ctx.storage.put<StoredState>("state", {
        params,
        startedAt: Date.now(),
        cancelRequested: false,
      });
      // Schedule alarm for "now" — alarm() runs the actual loop with
      // a longer compute window than a regular fetch handler.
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
      const state = await this.ctx.storage.get<StoredState>("state");
      if (state) {
        state.cancelRequested = true;
        await this.ctx.storage.put("state", state);
      }
      // Best-effort sandbox kill — the run-driver gives each run a
      // dedicated `run-${agentTaskId}` sandbox, so killing all its
      // processes only affects this run. Safe to call even if state
      // has already been cleared (the run already finished).
      const agentTaskId =
        state?.params.agentTaskId ??
        new URL(request.url).searchParams.get("agentTaskId") ??
        undefined;
      if (agentTaskId) {
        try {
          const sandbox = getSandbox(this.env.Sandbox, `run-${agentTaskId}`);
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
      const state = await this.ctx.storage.get<StoredState>("state");
      return new Response(JSON.stringify(state ?? null), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    return new Response("not found", { status: 404 });
  }

  async alarm(): Promise<void> {
    const state = await this.ctx.storage.get<StoredState>("state");
    if (!state) return;
    if (state.cancelRequested) {
      // Cancel arrived before alarm fired; nothing to start.
      await this.ctx.storage.delete("state");
      return;
    }

    // Resolve the user's per-user D1 → drizzle binding.
    const d1 = getD1Manager(this.env);
    const db = await getUserDb(state.params.userId, this.env.liaoran_control, d1);

    try {
      await executeRun(
        this.env.Sandbox,
        this.env.liaoran_artifacts,
        db,
        state.params.userId,
        {
          agentTaskId: state.params.agentTaskId,
          prompt: state.params.prompt,
          model: state.params.model,
          systemPrompt: state.params.systemPrompt,
          resumeMessages: state.params.resumeMessages,
          projectId: state.params.projectId,
        },
        {
          UserRoom: this.env.UserRoom,
          CF_ACCOUNT_ID: this.env.CF_ACCOUNT_ID,
          CF_API_TOKEN: this.env.CF_API_TOKEN,
        },
      );
    } catch (e) {
      // executeRun handles its own failure path (writes to agent_tasks);
      // log and move on so the DO doesn't crash-loop on the alarm.
      console.error("[AgentRun] alarm failed:", e);
    } finally {
      await this.ctx.storage.delete("state");
    }
  }
}
