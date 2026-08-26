import { log } from "../../lib/log";
import type { UserDb } from "../../lib/user-db";
import { getProjectSandbox, isSandboxRunning } from "./provision";
import {
  deleteBackupObjects,
  getSandboxRow,
  setSandboxBackup,
} from "./registry";





const SANDBOX_BACKUP_TTL_S = 30 * 24 * 3600;


const inflightSnapshots = new Map<
  string,
  { run: Promise<void>; trailing: boolean }
>();

export function snapshotSandboxCoalesced(
  env: Pick<Env, "Sandbox" | "BACKUP_BUCKET" | "IS_DEV">,
  db: UserDb,
  sandboxKey: string,
): Promise<void> {
  const current = inflightSnapshots.get(sandboxKey);
  if (current) {
    current.trailing = true;
    return current.run;
  }
  const entry = { trailing: false, run: Promise.resolve() };
  entry.run = (async () => {
    try {
      do {
        entry.trailing = false;
        await snapshotSandbox(env, db, sandboxKey);
      } while (entry.trailing);
    } finally {
      inflightSnapshots.delete(sandboxKey);
    }
  })();
  inflightSnapshots.set(sandboxKey, entry);
  return entry.run;
}


export async function snapshotSandbox(
  env: Pick<Env, "Sandbox" | "BACKUP_BUCKET" | "IS_DEV">,
  db: UserDb,
  sandboxKey: string,
): Promise<void> {
  const row = await getSandboxRow(db, sandboxKey).catch(() => null);
  if (!row) return;



  if (!(await isSandboxRunning(env, sandboxKey))) return;
  try {
    const backup = await getProjectSandbox(env, sandboxKey).createBackup({
      dir: "/workspace",
      ttl: SANDBOX_BACKUP_TTL_S,
      ...(env.IS_DEV === "1" ? { localBucket: true } : {}),
    });
    await setSandboxBackup(db, sandboxKey, JSON.stringify(backup));


    await deleteBackupObjects(env, row.backupJson);
  } catch (error) {
    log.error("sandbox", "snapshot failed", error, { sandboxKey });
  }
}
