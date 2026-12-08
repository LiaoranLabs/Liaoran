import type {
  DirectoryBackup,
  DirectoryBackupRecord,
  SandboxBackupError,
  SandboxFileError,
} from "@cloudflare/sandbox";

import { capture } from "./processes.ts";
import { SANDBOX_BACKUP_EXCLUDES, SANDBOX_LOCAL_DIR } from "./staging.ts";

export type Backup = DirectoryBackupRecord & { expiresAt: number };
const metaKey = (id: string) => `backups/${id}.meta.json`;
const BACKUP_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const INSTALL_RESTORED_DIRECTORY = `
import errno
import os
import shutil
import sys

source, target = sys.argv[1:]
target = os.path.join(os.path.realpath(os.path.dirname(target)), os.path.basename(target))
if os.path.islink(source) or not os.path.isdir(source):
    raise OSError(errno.ENOTDIR, "Staged backup is not a directory", source)
if os.path.islink(target) or (os.path.lexists(target) and not os.path.isdir(target)):
    raise OSError(errno.ENOTDIR, "Restore target is not a directory", target)

with open("/proc/self/mountinfo") as mounts:
    for entry in mounts:
        path = entry.split()[4]
        if path == target or path.startswith(target + "/"):
            raise OSError(errno.EBUSY, "Restore target contains a mount", path)

if os.path.isdir(target):
    shutil.rmtree(target)
os.rename(source, target)
`;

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
  const backup = await backups.backup({ dir, exclude: SANDBOX_BACKUP_EXCLUDES, signal });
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
  container: Container,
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
  const restore = async (dir?: string) => {
    signal?.throwIfAborted();
    try {
      await backups.restore(backup, { dir, signal });
    } catch (error) {
      if ((error as Partial<SandboxBackupError>)?.code === "BACKUP_NOT_FOUND")
        throw new BackupGoneError(`BACKUP_NOT_FOUND: ${backup.id}`);
      throw error;
    }
  };

  try {
    await restore();
  } catch (error) {
    const failure = error as Partial<SandboxFileError> | undefined;
    if (failure?.code !== "EXDEV" || failure.path !== SANDBOX_LOCAL_DIR) throw error;
    const staged = `${SANDBOX_LOCAL_DIR}.restore-${crypto.randomUUID()}`;
    await restore(staged);
    try {
      await capture(container, [
        "python3", "-c", INSTALL_RESTORED_DIRECTORY, staged, SANDBOX_LOCAL_DIR,
      ], { signal });
    } catch (installError) {
      if (!signal?.aborted && container.running) {
        await capture(container, ["rm", "-rf", "--one-file-system", "--", staged], { signal }).catch(() => {});
      }
      throw installError;
    }
  }
  return { ...backup, expiresAt };
}
