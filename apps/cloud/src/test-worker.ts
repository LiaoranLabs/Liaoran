import { DurableObject } from "cloudflare:workers";
import { UserData as ProductionUserData } from "./user-data";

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
}

export { Sandbox } from "./agent/sandbox/do";

export class LiaoranTaskAgent extends DurableObject<Env> {
  async fetch(): Promise<Response> {
    return new Response("LiaoranTaskAgent test stub", { status: 501 });
  }
}

export class UserWorkspace extends DurableObject<Env> {
  async fetch(): Promise<Response> {
    return new Response("UserWorkspace test stub", { status: 501 });
  }
}

export default {
  async fetch(): Promise<Response> {
    return new Response("test-worker", { status: 200 });
  },
};
