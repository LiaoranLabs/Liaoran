/**
 * Slim Worker entry used only by the vitest-pool-workers test runtime.
 *
 * The production entry (src/worker.ts) pulls every Hono route, including
 * `routes/auth.ts` → `better-auth`. Inside workerd, better-auth's dist
 * does a deep import (`@better-auth/core/utils/is-api-error`) that
 * workerd's stricter ESM resolution rejects, so the test isolate
 * crashes during module load before any test runs.
 *
 * On top of that, re-exporting the real `LiaoranTaskAgent` /
 * `ProjectWorkspace` pulls `@cloudflare/think`, whose compiled .js
 * does a bare `import "ai"` that workerd inside vitest-pool-workers
 * can't satisfy either. The agent-touching tests are skipped while
 * that's outstanding — see test/agent-gc.test.ts. Until the upstream
 * package fixes that import, the test worker stubs both classes so
 * wrangler's DO bindings still resolve and the harness can boot for
 * unrelated tests (D1, R2, user provisioning, services).
 */

import { DurableObject } from "cloudflare:workers";

export { LocalD1Vault } from "./local-d1";
export { UserRoom } from "./user-room";

export class LiaoranTaskAgent extends DurableObject<Env> {
  async fetch(): Promise<Response> {
    return new Response("LiaoranTaskAgent test stub", { status: 501 });
  }
}

export class ProjectWorkspace extends DurableObject<Env> {
  async fetch(): Promise<Response> {
    return new Response("ProjectWorkspace test stub", { status: 501 });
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
