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
  getProjectSandbox,
  sandboxKeyForProject,
} from "../src/agent/sandbox/provision";
import { provisionTestUser } from "./user-fixture";
import { setUserEntitlementPlanOverride } from "../src/lib/billing/entitlements";
import { readExecEvents } from "../src/agent/sandbox/exec";

const enabled = !!process.env.RUN_SANDBOX_IT;

describe.skipIf(!enabled)("sandbox container integration", () => {
  let id: string;
  let userId: string;
  const projectDir = "/workspace/projects/integration";

  beforeAll(async () => {
    ({ userId } = await provisionTestUser("Container workspace"));
    await setUserEntitlementPlanOverride(env.HYPERDRIVE, userId, "max");
    id = await sandboxKeyForProject(userId, "integration");
    await getProjectSandbox(env, id).configureWorkspace({
      userId,
      sandboxKey: id,
      projectDir,
    });
  });

  it("execs a command and streams stdout to completion", async () => {
    const sandbox = getProjectSandbox(env, id);
    const stream = await sandbox.execStream("echo hi", { cwd: "/workspace" });
    let stdout = "";
    let exitCode: number | null = null;
    for await (const event of readExecEvents(
      stream,
      new AbortController().signal,
    )) {
      if (event.type === "stdout") stdout += event.data;
      if (event.type === "complete") exitCode = event.exitCode;
    }
    expect(stdout.trim()).toBe("hi");
    expect(exitCode).toBe(0);
  });

  it("shares uploads and generated files with container commands", async () => {
    const sandbox = getProjectSandbox(env, id);
    const workspace = await getAgentByName(env.UserWorkspace, userId);
    await workspace.writeFile(`${projectDir}/input.txt`, "shared input");
    const stream = await sandbox.execStream("cat input.txt > output.txt");
    for await (const event of readExecEvents(
      stream,
      new AbortController().signal,
    )) {
      if (event.type === "error") throw new Error(event.error);
      if (event.type === "complete") expect(event.exitCode).toBe(0);
    }
    expect(await workspace.readFile(`${projectDir}/output.txt`)).toBe(
      "shared input",
    );
  });

  it("destroys cleanly", async () => {
    const sandbox = getProjectSandbox(env, id);
    await expect(sandbox.destroy()).resolves.not.toThrow();
  });
});
