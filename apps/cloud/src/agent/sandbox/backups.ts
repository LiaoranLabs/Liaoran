import type {
  DirectoryBackup,
  DirectoryBackupRecord,
  SandboxBackupError,
} from "@cloudflare/sandbox";

import { SANDBOX_LOCAL_DIR } from "./staging.ts";

export type Backup = DirectoryBackupRecord & { expiresAt: number };
const metaKey = (id: string) => `backups/${id}.meta.json`;
const BACKUP_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export class BackupGoneError extends Error {}

export function backupObjectKeys(id: string): string[] {
  return BACKUP_ID.test(id) ? [`backups/${id}.tar.zst`, metaKey(id)] : [];
}

export async function deleteBackup(bucket: R2Bucket, id: string) {
  const keys = backupObjectKeys(id);
  if (keys.length) await bucket.delete(keys).catch(() => {});
}

export async function saveBackup(
  backups: DirectoryBackup,
  bucket: R2Bucket,
  dir: string,
  expiresAt: number,
  signal?: AbortSignal,
): Promise<Backup> {
  const backup = await backups.backup({ dir, signal });
  try {
    signal?.throwIfAborted();
    await bucket.put(metaKey(backup.id), JSON.stringify({ expiresAt }));
    signal?.throwIfAborted();
  } catch (error) {
    await deleteBackup(bucket, backup.id);
    throw error;
  }
  return { ...backup, expiresAt };
}

export async function restoreBackup(
  backups: DirectoryBackup,
  bucket: R2Bucket,
  backup: Backup,
  signal?: AbortSignal,
): Promise<Backup> {
  signal?.throwIfAborted();
  if (
    !BACKUP_ID.test(backup.id) ||
    backup.dir !== SANDBOX_LOCAL_DIR ||
    backup.format !== "tar+zstd/1"
  )
    throw new BackupGoneError(`BACKUP_INVALID: ${backup.id}`);
  const meta = await bucket.get(metaKey(backup.id));
  if (!meta) throw new BackupGoneError(`BACKUP_NOT_FOUND: ${backup.id}`);
  const { expiresAt } = await meta.json<{ expiresAt: number }>();
  if (!Number.isFinite(expiresAt) || Date.now() + 60_000 > expiresAt)
    throw new BackupGoneError(`BACKUP_EXPIRED: ${backup.id}`);
  signal?.throwIfAborted();
  await backups.restore(backup, { signal }).catch((e: unknown) => {
    throw (e as Partial<SandboxBackupError>)?.code === "BACKUP_NOT_FOUND"
      ? new BackupGoneError(`BACKUP_NOT_FOUND: ${backup.id}`)
      : e;
  });
  return { ...backup, expiresAt };
}
