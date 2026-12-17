import type { TenantDb } from "../../db";
import { log } from "../../lib/log";
import type { Backup } from "./backups";
import { getUserSandbox, sandboxRuntime } from "./provision";
import {
  deleteBackupObjects,
  getSandboxRow,
  setSandboxBackup,
} from "./registry";

const SANDBOX_BACKUP_TTL_S = 30 * 24 * 3600;

export async function snapshotSandbox(
  env: Pick<Env, "Sandbox" | "BACKUP_BUCKET">,
  db: TenantDb,
  sandboxKey: string,
): Promise<void> {
  if ((await sandboxRuntime(env, sandboxKey))?.status !== "running") return;
  await recordSnapshot(env, db, sandboxKey, (ttl) =>
    getUserSandbox(env, sandboxKey).createBackup({ ttl }),
  );
}

export async function recordSnapshot(
  env: Pick<Env, "BACKUP_BUCKET">,
  db: TenantDb,
  sandboxKey: string,
  createBackup: (ttl: number) => Promise<Backup | null>,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) return;
  const row = await getSandboxRow(db, sandboxKey).catch(() => null);
  if (!row || signal?.aborted) return;
  try {
    const backup = await createBackup(SANDBOX_BACKUP_TTL_S);
    if (!backup) return;
    const next = JSON.stringify(backup);
    const saved = !signal?.aborted && await setSandboxBackup(db, row, next);
    await deleteBackupObjects(env, saved ? row.backupJson : next);
  } catch (error) {
    if (!signal?.aborted) log.error("sandbox", "snapshot failed", error, { sandboxKey });
  }
}
