import type { SandboxRunState } from "@liaoran/shared/agent/sandbox-tools";
import type { TenantDb } from "../../db";
import { log } from "../../lib/log";
import type { Sandbox as WorkbenchDO } from "./do";
import {
  deleteBackupObjects,
  deleteSandboxRow,
  getSandboxRow,
} from "./registry";

export const SANDBOX_CONTAINER_SNAPSHOT = true;

export const SANDBOX_STOPPING_MESSAGE = "Sandbox is stopping";
export const SANDBOX_NOT_READY_MESSAGE = "Sandbox workspace is not ready";

export const SANDBOX_SYNC_CLOSED_MESSAGE = "Sandbox workspace connection was closed";

export function isSandboxSyncClosed(error: unknown): boolean {
  return error instanceof Error && error.message === SANDBOX_SYNC_CLOSED_MESSAGE;
}

export function isSandboxNotReady(error: unknown): boolean {
  return error instanceof Error && error.message === SANDBOX_NOT_READY_MESSAGE;
}

export function isSandboxStopping(error: unknown): boolean {
  return error instanceof Error && error.message === SANDBOX_STOPPING_MESSAGE;
}

export async function sandboxKeyForUser(userId: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`user:${userId}`),
  );
  const hex = [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `wb-${hex.slice(0, 56)}`;
}

export function getUserSandbox(
  env: Pick<Env, "Sandbox">,
  sandboxKey: string,
): DurableObjectStub<WorkbenchDO> {
  return env.Sandbox.getByName(sandboxKey);
}

export async function destroySandbox(
  env: Pick<Env, "Sandbox">,
  db: TenantDb,
  sandboxKey: string,
): Promise<void> {
  await getUserSandbox(env, sandboxKey)
    .destroy()
    .catch((error) =>
      log.error("sandbox", "destroy failed", error, { sandboxKey }),
    );
  await deleteSandboxRow(db, sandboxKey).catch(() => {});
}

export async function sandboxRunState(
  env: Pick<Env, "Sandbox">,
  sandboxKey: string,
): Promise<SandboxRunState> {
  try {
    return await getUserSandbox(env, sandboxKey).runState();
  } catch {
    return "stopped";
  }
}

export async function purgeSandbox(
  env: Pick<Env, "Sandbox" | "BACKUP_BUCKET">,
  db: TenantDb,
  sandboxKey: string,
): Promise<void> {
  const row = await getSandboxRow(db, sandboxKey).catch(() => null);
  await getUserSandbox(env, sandboxKey).purge();
  await Promise.all([
    deleteBackupObjects(env, row?.backupJson ?? null),
    deleteSandboxRow(db, sandboxKey).catch(() => {}),
  ]);
}
