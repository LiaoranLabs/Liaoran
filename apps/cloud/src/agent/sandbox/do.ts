/**
 * The Sandbox Durable Object class both worker entries export —
 * wrangler binds `class_name: "Sandbox"` against whichever `main` is
 * active, so the vitest entry (test-worker.ts) must export it too or
 * liveness/destroy RPCs throw "does not export a Sandbox Durable
 * Object" at test time.
 */
import { Sandbox as SandboxBase } from "@cloudflare/sandbox";

export class Sandbox extends SandboxBase {
  /** Liveness probe for the status endpoints. Reading the runtime
   * flag wakes only the DO isolate — it never starts the container,
   * so polling stays free of restore-on-touch side effects. */
  isContainerRunning(): boolean {
    return this.ctx.container?.running === true;
  }
}
