import { DurableObject } from "cloudflare:workers";
import { UserData as ProductionUserData } from "./user-data";
import type { ReminderTask } from "./scheduling/user-scheduler";

// PostgreSQL is not rolled back by workerd's storage reset. Drain background
// writes before tests truncate the disposable database or evict their DOs.
const backgroundWork = new Set<Promise<unknown>>();

export async function drainTestBackgroundWork(): Promise<void> {
  while (backgroundWork.size) {
    const batch = [...backgroundWork];
    backgroundWork.clear();
    const results = await Promise.allSettled(batch);
    const failed = results.find((result) => result.status === "rejected");
    if (failed?.status === "rejected") throw failed.reason;
  }
}

export class UserData extends ProductionUserData {
  constructor(ctx: DurableObjectState, env: Env) {
    const waitUntil = ctx.waitUntil.bind(ctx);
    ctx.waitUntil = (promise) => {
      backgroundWork.add(promise);
      waitUntil(promise);
    };
    super(ctx, env);
  }
  override async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (request.method === "GET" && path === "/reminders/_test-list") {
      return Response.json(await this.scheduler.getReminderState());
    }
    if (request.method === "POST" && path === "/reminders/_test-fire") {
      const { now } = await request.json<{ now?: string }>();
      return Response.json({
        ok: true,
        ...(await this.scheduler.runDue(now ? new Date(now) : new Date())),
      });
    }
    if (request.method === "POST" && path === "/reminders/reconcile-task") {
      const { userId, task, now } = await request.json<{
        userId: string;
        task: ReminderTask;
        now?: string;
      }>();
      return Response.json({
        ok: true,
        ...(await this.scheduler.reconcileTask(
          userId,
          task,
          now ? new Date(now) : new Date(),
        )),
      });
    }
    return super.fetch(request);
  }
}

export { Sandbox } from "./agent/sandbox/do";
export { SandboxBackupGateway } from "./agent/sandbox/backup-gateway";

export class LiaoranTaskAgent extends DurableObject<Env> {
  async fetch(): Promise<Response> {
    return new Response("LiaoranTaskAgent test stub", { status: 501 });
  }
}

export { UserWorkspace } from "./agent/user-workspace";

export default {
  async fetch(): Promise<Response> {
    return new Response("test-worker", { status: 200 });
  },
};

export { WorkspaceProxy, WorkspaceServiceProxy } from "@cloudflare/computer";
