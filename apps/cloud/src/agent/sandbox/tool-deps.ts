import type { Sandbox } from "./do";
import { agentSandboxEnabled } from "@liaoran/shared/agent/sandbox-tools";
import { resolveProjectDir } from "../../services/project-workspace";
import type { TenantDb } from "../../db";
import type { SandboxExecDeps } from "../../lib/agent-tools/types";
import { broadcastToUser } from "../../lib/broadcast";
import { getProjectSandbox } from "./provision";
import {
  getSandboxRow,
  setSandboxBackup,
  touchSandboxThrottled,
} from "./registry";

export { agentSandboxEnabled };

export interface SandboxToolDepsInput {
  env: Pick<Env, "Sandbox" | "UserData" | "UserWorkspace" | "BACKUP_BUCKET">;

  db: TenantDb;
  userId: string;

  sandboxKey: string;
  projectId: string;
}

export async function ensureWorkbenchReady(
  input: SandboxToolDepsInput,
): Promise<DurableObjectStub<Sandbox>> {
  const sandboxKey = input.sandboxKey;
  const sandbox = getProjectSandbox(input.env, sandboxKey);

  const [row, projectDir] = await Promise.all([
    getSandboxRow(input.db, sandboxKey),
    resolveProjectDir(input.db, input.projectId),
  ]);
  const { cold, staleBackup } = await sandbox.prepareWorkspace(
    { userId: input.userId, sandboxKey, projectDir },
    row?.backupJson ? JSON.parse(row.backupJson) : null,
  );

  await Promise.all([
    staleBackup
      ? setSandboxBackup(input.db, sandboxKey, null).catch(() => {})
      : null,
    touchSandboxThrottled(input.db, {
      sandboxKey,
      projectId: input.projectId,
    }),
    cold
      ? broadcastToUser(input.env.UserData, input.userId, {
          type: "sandbox.status-changed",
          sandboxKey,
          projectId: input.projectId,
          status: "running",
        }).catch(() => {})
      : null,
  ]);
  return sandbox;
}

function describeProvisionFailure(e: unknown): Error {
  const message = e instanceof Error ? e.message : String(e);
  return new Error(
    `sandbox unavailable (capacity or provisioning failure): ${message}. ` +
      "Other task sandboxes may be occupying the slots; retry shortly.",
  );
}

export function createSandboxToolDeps(
  input: SandboxToolDepsInput,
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
    getExec: ready,
    getPreviewUrl: async (port) => {
      const sandbox = await ready();

      return sandbox.openTunnel(port);
    },
    startServer: async ({ command, cwd, port, readyTimeoutMs }) => {
      const sandbox = await ready();

      return sandbox.startServer({ command, cwd, port, readyTimeoutMs });
    },
  };
}
