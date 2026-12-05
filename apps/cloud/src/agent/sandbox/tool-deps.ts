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
import {
  getSandboxRow,
  setSandboxBackup,
  touchSandboxThrottled,
} from "./registry";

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

  const [row] = await Promise.all([
    getSandboxRow(input.db, sandboxKey),
    touchSandboxThrottled(input.db, sandboxKey),
  ]);
  const { staleBackup } = await sandbox.prepareWorkspace(
    { userId: input.userId, sandboxKey },
    row?.backupJson ? JSON.parse(row.backupJson) : null,
  );
  if (staleBackup && row?.backupJson)
    await setSandboxBackup(input.db, sandboxKey, null, row.backupJson).catch(() => {});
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
  input: SandboxToolDepsInput & { projectDir: string },
): SandboxExecDeps {
  let readyPromise: Promise<DurableObjectStub<Sandbox>> | null = null;
  const ready = () => {
    readyPromise ??= ensureWorkbenchReady(input).catch((e) => {
      readyPromise = null;
      throw describeProvisionFailure(e);
    });
    return readyPromise;
  };

  return {
    getExec: async () => {
      const sandbox = await ready();
      return {
        execStream: (command, options) =>
          sandbox.execStream(command, {
            ...options,
            cwd: options?.cwd ?? input.projectDir,
          }),
      };
    },
    getPreviewUrl: async (port) => (await ready()).openTunnel(port),
    startServer: async ({ command, cwd, port, readyTimeoutMs }) =>
      (await ready()).startServer({
        command,
        cwd: cwd ?? input.projectDir,
        port,
        readyTimeoutMs,
      }),
  };
}
