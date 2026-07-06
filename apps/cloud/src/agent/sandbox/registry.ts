/**
 * Sandbox Task Workbench registry — PER-USER (user-DB table; moved
 * out of control D1 2026-07-06). Rows are user state: writes shard
 * per user DO, ownership is implicit in the DB handle, and nothing
 * here syncs to clients (server-only table).
 *
 * GC is LAZY — `listExpiredSandboxes` feeds a sweep that runs when
 * the user lists their workbenches. The cost backstops don't depend
 * on it: containers self-sleep (no charge while stopped) and R2
 * snapshots die to the bucket's 31d lifecycle rule.
 */
import { and, desc, eq, isNull, lt, or } from "drizzle-orm";
import { sandboxes } from "../../db/user/schema";
import type { UserDb } from "../../lib/user-db";

export const SANDBOX_IDLE_TTL_MS = 24 * 3600_000;
export const SANDBOX_MAX_IDLE_MS = 30 * 24 * 3600_000;

export interface SandboxRow {
  sandboxKey: string;
  projectId: string;
  backupJson: string | null;
  /** ISO strings (user-DB timestamp convention). No status column:
   * liveness is probed (auto-sleep/GC would make a stored flag lie),
   * and provisioning failures surface as thrown errors, not rows. */
  createdAt: string;
  lastUsedAt: string;
}

export async function touchSandbox(
  db: UserDb,
  input: { sandboxKey: string; projectId: string },
): Promise<void> {
  const now = new Date().toISOString();
  await db
    .insert(sandboxes)
    .values({ ...input, createdAt: now, lastUsedAt: now })
    .onConflictDoUpdate({
      target: sandboxes.sandboxKey,
      set: { lastUsedAt: now },
    });
}

/** Throttle shield for the hot read paths (file browsing fires one
 * ensureWorkbenchReady per expanded dir): lastUsedAt feeds 24h/30d
 * TTLs, so one write per 30s per workbench is plenty. Per-isolate;
 * deleteSandboxRow clears the entry so purge→recreate within the
 * window still inserts. */
const lastTouchAt = new Map<string, number>();
const TOUCH_THROTTLE_MS = 30_000;

export async function touchSandboxThrottled(
  db: UserDb,
  input: { sandboxKey: string; projectId: string },
): Promise<void> {
  const now = Date.now();
  if (now - (lastTouchAt.get(input.sandboxKey) ?? 0) < TOUCH_THROTTLE_MS) {
    return;
  }
  lastTouchAt.set(input.sandboxKey, now);
  await touchSandbox(db, input);
}

/**
 * Delete a stored snapshot's R2 objects. Key layout mirrors the SDK's
 * `backups/<id>/{data.sqsh,meta.json}`; the handle's id field is
 * DirectoryBackup.`id` — NOT `backupId` (a past bug read the wrong
 * field and silently never deleted anything). Best-effort, idempotent.
 */
export async function deleteBackupObjects(
  env: Pick<Env, "BACKUP_BUCKET">,
  backupJson: string | null,
): Promise<void> {
  if (!backupJson) return;
  let id: string | undefined;
  try {
    id = (JSON.parse(backupJson) as { id?: string }).id;
  } catch {
    return;
  }
  if (!id) return;
  await Promise.allSettled([
    env.BACKUP_BUCKET.delete(`backups/${id}/data.sqsh`),
    env.BACKUP_BUCKET.delete(`backups/${id}/meta.json`),
  ]);
}

/** Stores/clears the serialized DirectoryBackup handle. */
export async function setSandboxBackup(
  db: UserDb,
  sandboxKey: string,
  backupJson: string | null,
): Promise<void> {
  await db
    .update(sandboxes)
    .set({ backupJson })
    .where(eq(sandboxes.sandboxKey, sandboxKey));
}

/**
 * Drop a workbench's snapshot entirely: handle AND R2 objects. The
 * invariant is that these travel together — a cleared handle with
 * live objects is an orphan only the 31d lifecycle rule reaps, and a
 * live handle with deleted objects is a dead restore. The one legal
 * split is tool-deps' dead-handle clear (objects already gone).
 */
export async function dropBackup(
  env: Pick<Env, "BACKUP_BUCKET">,
  db: UserDb,
  sandboxKey: string,
): Promise<void> {
  const row = await getSandboxRow(db, sandboxKey).catch(() => null);
  if (!row?.backupJson) return;
  await Promise.all([
    deleteBackupObjects(env, row.backupJson),
    setSandboxBackup(db, sandboxKey, null),
  ]);
}

export async function listSandboxes(db: UserDb): Promise<SandboxRow[]> {
  // Most-recently-used first — the one order every consumer wants.
  return (await db
    .select()
    .from(sandboxes)
    .orderBy(desc(sandboxes.lastUsedAt))) as SandboxRow[];
}

export async function getSandboxRow(
  db: UserDb,
  sandboxKey: string,
): Promise<SandboxRow | null> {
  const rows = await db
    .select()
    .from(sandboxes)
    .where(eq(sandboxes.sandboxKey, sandboxKey))
    .limit(1);
  return (rows[0] as SandboxRow | undefined) ?? null;
}

export async function deleteSandboxRow(
  db: UserDb,
  sandboxKey: string,
): Promise<void> {
  lastTouchAt.delete(sandboxKey);
  await db.delete(sandboxes).where(eq(sandboxes.sandboxKey, sandboxKey));
}

export async function listExpiredSandboxes(
  db: UserDb,
  now: Date,
): Promise<Array<{ sandboxKey: string }>> {
  // ISO-8601 strings compare lexicographically, so lt() on the text
  // column is a correct time comparison.
  const idleBefore = new Date(now.getTime() - SANDBOX_IDLE_TTL_MS).toISOString();
  const abandonedBefore = new Date(
    now.getTime() - SANDBOX_MAX_IDLE_MS,
  ).toISOString();
  // Idle rows WITHOUT a snapshot are pure debris after 24h (the disk
  // died 10 minutes after last use). Rows holding a snapshot keep a
  // 30-day INACTIVITY restore window. Both key off lastUsedAt — a
  // createdAt hard age would reap a workbench in continuous use.
  return db
    .select({ sandboxKey: sandboxes.sandboxKey })
    .from(sandboxes)
    .where(
      or(
        and(
          lt(sandboxes.lastUsedAt, idleBefore),
          isNull(sandboxes.backupJson),
        ),
        lt(sandboxes.lastUsedAt, abandonedBefore),
      ),
    );
}
