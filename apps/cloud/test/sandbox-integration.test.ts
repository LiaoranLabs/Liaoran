/**
 * Real-container integration test — needs a Docker host and the
 * sandbox image build, so it only runs when explicitly asked:
 *
 *   RUN_SANDBOX_IT=1 pnpm --dir apps/cloud exec vitest run test/sandbox-integration.test.ts
 *
 * Exercises the SDK surface our modules depend on (exec streaming,
 * file round-trip, destroy) against a real container via wrangler's
 * local runtime.
 */
import { env } from "cloudflare:test";
import { getAgentByName } from "agents";
import { beforeAll, describe, expect, it } from "vitest";

import {
  getUserSandbox,
  sandboxKeyForUser,
} from "../src/agent/sandbox/provision";
import { provisionTestUser } from "./user-fixture";
import { setUserEntitlementPlanOverride } from "../src/lib/billing/entitlements";
import { readExecEvents } from "../src/agent/sandbox/exec";
import type { SandboxCommandJob } from "../src/agent/sandbox/command-job";

const enabled = !!process.env.RUN_SANDBOX_IT;

async function runToCompletion(
  sandbox: ReturnType<typeof getUserSandbox>,
  command: string,
  cwd?: string,
) {
  const stream = await sandbox.execStream(command, {
    cwd,
    job: { id: crypto.randomUUID(), agentTaskId: "integration", waitMs: 60_000 },
  });
  let job: SandboxCommandJob | undefined;
  for await (const event of readExecEvents(stream, new AbortController().signal))
    if (event.type === "job") job = event.job;
  return job;
}

describe.skipIf(!enabled)("sandbox container integration", () => {
  let id: string;
  let userId: string;
  const projectDir = "/workspace/projects/integration";

  beforeAll(async () => {
    ({ userId } = await provisionTestUser("Container workspace"));
    await setUserEntitlementPlanOverride(env.HYPERDRIVE, userId, "max");
    id = await sandboxKeyForUser(userId);
    await getUserSandbox(env, id).prepareWorkspace({ userId, sandboxKey: id });
  });

  it("execs a command and streams stdout to completion", async () => {
    const sandbox = getUserSandbox(env, id);
    const job = await runToCompletion(sandbox, "echo hi", "/workspace");
    expect(job?.stdout.trim()).toBe("hi");
    expect(job?.exitCode).toBe(0);
  });

  it("shares uploads and generated files with container commands", async () => {
    const sandbox = getUserSandbox(env, id);
    const workspace = await getAgentByName(env.UserWorkspace, userId);
    await workspace.writeFile(`${projectDir}/input.txt`, "shared input");
    const job = await runToCompletion(sandbox, "cat input.txt > output.txt", projectDir);
    expect(job).toMatchObject({ status: "completed", exitCode: 0 });
    expect(await workspace.readFile(`${projectDir}/output.txt`)).toBe(
      "shared input",
    );
  });

  it("destroys cleanly", async () => {
    const sandbox = getUserSandbox(env, id);
    await expect(sandbox.destroy()).resolves.not.toThrow();
  });
});
