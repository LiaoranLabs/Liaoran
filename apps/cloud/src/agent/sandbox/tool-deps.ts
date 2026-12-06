import type { Sandbox } from "./do";
import { agentSandboxEnabled } from "@liaoran/shared/agent/sandbox-tools";
import type { TenantDb } from "../../db";
import type { SandboxExecDeps } from "../../lib/agent-tools/types";
import { asBillingLimitError } from "../../lib/billing/errors";
import {
  getUserSandbox,
  isSandboxNotReady,
  isSandboxStopping,
  sandboxKeyForUser,
} from "./provision";
import { touchSandboxThrottled } from "./registry";

export { agentSandboxEnabled };

export interface SandboxToolDepsInput {
  env: Pick<Env, "Sandbox" | "UserWorkspace" | "BACKUP_BUCKET">;

  db: TenantDb;
  userId: string;
}

export async function ensureWorkbenchReady(
  input: SandboxToolDepsInput,
): Promise<DurableObjectStub<Sandbox>> {
  const sandboxKey = await sandboxKeyForUser(input.userId);
  const sandbox = getUserSandbox(input.env, sandboxKey);

  await touchSandboxThrottled(input.db, sandboxKey);
  await sandbox.prepareWorkspace({ userId: input.userId, sandboxKey });
  return sandbox;
}

function describeProvisionFailure(e: unknown): Error {
  const billing = asBillingLimitError(e);
  if (billing) return billing;
  if (isSandboxStopping(e))
    return new Error("sandbox is stopping; retry shortly.");
  if (isSandboxNotReady(e))
    return new Error(
      "sandbox workspace is still being prepared; progress is kept, retry shortly.",
    );
  const message = e instanceof Error ? e.message : String(e);
  return new Error(
    `sandbox unavailable (capacity or provisioning failure): ${message}. ` +
      "Other sandboxes may be occupying the slots; retry shortly.",
  );
}

export function createSandboxToolDeps(
  input: SandboxToolDepsInput & {
    projectDir: string;
    commandJobs: { agentTaskId: string; watch: (id: string) => Promise<void> };
  },
): SandboxExecDeps {
  let readyPromise: Promise<DurableObjectStub<Sandbox>> | null = null;
  const ready = () => {
    readyPromise ??= ensureWorkbenchReady(input).catch((e) => {
      readyPromise = null;
      throw describeProvisionFailure(e);
    });
    return readyPromise;
  };
  const jobs = input.commandJobs;

  return {
    getExec: async () => {
      const sandbox = await ready();
      return {
        execStream: (command, options) =>
          sandbox.execStream(command, {
            ...options,
            cwd: options.cwd ?? input.projectDir,
          }),
      };
    },
    getPreviewUrl: async (port) => (await ready()).openTunnel(port),
    jobs: {
      get: (id, cancel) => getSandboxCommandJob(
        input.env, input.userId, jobs.agentTaskId, id, cancel,
      ),
      list: async () => getUserSandbox(
        input.env, await sandboxKeyForUser(input.userId),
      ).listSandboxCommandJobs(jobs.agentTaskId),
      watch: jobs.watch,
    },
    startServer: async ({ agentTaskId, command, cwd, port, readyTimeoutMs }) =>
      (await ready()).startServer({
        agentTaskId,
        command,
        cwd: cwd ?? input.projectDir,
        port,
        readyTimeoutMs,
      }),
  };
}

export async function getSandboxCommandJob(
  env: Pick<Env, "Sandbox">,
  tenantId: string,
  agentTaskId: string,
  id: string,
  cancel?: boolean,
) {
  const sandbox = getUserSandbox(env, await sandboxKeyForUser(tenantId));
  return sandbox.sandboxCommandJob(agentTaskId, id, cancel);
}
