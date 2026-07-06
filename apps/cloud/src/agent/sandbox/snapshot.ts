import { log } from "../../lib/log";
import type { UserDb } from "../../lib/user-db";
import { getProjectSandbox, isSandboxRunning } from "./provision";
import {
  deleteBackupObjects,
  getSandboxRow,
  setSandboxBackup,
} from "./registry";

// Aligned with SANDBOX_MAX_IDLE_MS: every run conclusion mints a fresh
// 30d window, so an actively used workbench never expires (Codespaces
// retention semantics). Only 30d of total inactivity falls back to a
// clean hydrate (deps reinstall).
const SANDBOX_BACKUP_TTL_S = 30 * 24 * 3600;

/**
 * Coalescing wrapper for high-frequency user triggers (per-file
 * upload/mkdir). An N-file burst costs at most TWO squashes: the
 * first call snapshots immediately; calls landing while it runs set
 * a trailing flag, and ONE follow-up snapshot captures everything
 * written after the first squash started. A time-window debounce
 * here would silently drop trailing writes — the stored backup would
 * miss files uploaded after the first snapshot began, and auto-sleep
 * would make that loss permanent. Run-conclusion and Stop call
 * snapshotSandbox directly. Per-isolate state.
 */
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

/**
 * Point-in-time /workspace snapshot to R2 (squashfs). Called at run
 * conclusion and before a manual Stop's destroy — cold-start
 * restore-on-touch provisioning (tool-deps.ts) brings it back on the
 * next touch. Best-effort by contract: a failed snapshot must never
 * block run settlement; the fallback is a fresh hydrate (inputs only).
 */
export async function snapshotSandbox(
  env: Pick<Env, "Sandbox" | "BACKUP_BUCKET" | "IS_DEV">,
  db: UserDb,
  sandboxKey: string,
): Promise<void> {
  const row = await getSandboxRow(db, sandboxKey).catch(() => null);
  if (!row) return; // workbench never provisioned
  // NEVER snapshot a container that isn't running: createBackup would
  // boot a FRESH (empty) disk and clobber the good stored snapshot
  // with an empty one. The probe wakes only the DO, not the container.
  if (!(await isSandboxRunning(env, sandboxKey))) return;
  try {
    const backup = await getProjectSandbox(env, sandboxKey).createBackup({
      dir: "/workspace",
      ttl: SANDBOX_BACKUP_TTL_S,
      ...(env.IS_DEV === "1" ? { localBucket: true } : {}),
    });
    await setSandboxBackup(db, sandboxKey, JSON.stringify(backup));
    // Rolling delete: one live snapshot per workbench. Best-effort —
    // the 31d R2 lifecycle rule catches anything this misses.
    await deleteBackupObjects(env, row.backupJson);
  } catch (error) {
    log.error("sandbox", "snapshot failed", error, { sandboxKey });
  }
}
