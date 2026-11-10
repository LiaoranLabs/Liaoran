import type { TenantDb } from "../../db";
import { log } from "../../lib/log";
import type { Backup } from "./backups";
import { getUserSandbox, sandboxRunState } from "./provision";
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
  if ((await sandboxRunState(env, sandboxKey)) !== "running") return;
  await recordSnapshot(env, db, sandboxKey, (ttl) =>
    getUserSandbox(env, sandboxKey).createBackup({ ttl }),
  );
}

export async function recordSnapshot(
  env: Pick<Env, "BACKUP_BUCKET">,
  db: TenantDb,
  sandboxKey: string,
  createBackup: (ttl: number) => Promise<Backup>,
): Promise<void> {
  const row = await getSandboxRow(db, sandboxKey).catch(() => null);
  if (!row) return;
  try {
    const backup = await createBackup(SANDBOX_BACKUP_TTL_S);
    await setSandboxBackup(db, sandboxKey, JSON.stringify(backup));
    await deleteBackupObjects(env, row.backupJson);
  } catch (error) {
    log.error("sandbox", "snapshot failed", error, { sandboxKey });
  }
}
