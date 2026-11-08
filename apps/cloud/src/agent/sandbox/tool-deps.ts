import type { Sandbox } from "./do";
import { agentSandboxEnabled } from "@liaoran/shared/agent/sandbox-tools";
import { resolveProjectDir } from "../../services/project-workspace";
import { SANDBOX_LOCAL_DIR } from "./staging";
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
  const cold = !(await sandbox.configureWorkspace({
    userId: input.userId,
    sandboxKey,
    projectDir,
  }));
  if (cold && row?.backupJson) {
    try {
      const backup = JSON.parse(row.backupJson);
      if (backup.dir === SANDBOX_LOCAL_DIR) await sandbox.restoreBackup(backup);
      else await setSandboxBackup(input.db, sandboxKey, null).catch(() => {});
    } catch (e) {
      const msg = e instanceof Error ? `${e.name} ${e.message}` : String(e);
      if (
        /BACKUP_EXPIRED|BACKUP_NOT_FOUND|BackupExpired|BackupNotFound/.test(msg)
      ) {
        await setSandboxBackup(input.db, sandboxKey, null).catch(() => {});
      } else {
        throw new Error(
          `workbench restore failed, will retry on next access: ${msg}`,
        );
      }
    }
  }

  if (cold) await sandbox.markWorkspaceReady();

  await Promise.all([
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
