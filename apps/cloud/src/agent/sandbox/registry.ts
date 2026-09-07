import { and, desc, eq, isNull, lt, or } from "drizzle-orm";
import type { TenantDb } from "../../db";
import { sandboxes } from "../../db/schema/tenant";

export const SANDBOX_IDLE_TTL_MS = 24 * 3600_000;
export const SANDBOX_MAX_IDLE_MS = 30 * 24 * 3600_000;

export interface SandboxRow {
  sandboxKey: string;
  projectId: string;
  backupJson: string | null;

  createdAt: string;
  lastUsedAt: string;
}

export async function touchSandbox(
  db: TenantDb,
  input: { sandboxKey: string; projectId: string },
): Promise<void> {
  const now = new Date().toISOString();
  await db
    .insert(sandboxes)
    .values({ ...input, createdAt: now, lastUsedAt: now })
    .onConflictDoUpdate({
      target: [sandboxes.tenantKey, sandboxes.sandboxKey],
      set: { lastUsedAt: now },
    });
}

const lastTouchAt = new Map<string, number>();
const TOUCH_THROTTLE_MS = 30_000;

export async function touchSandboxThrottled(
  db: TenantDb,
  input: { sandboxKey: string; projectId: string },
): Promise<void> {
  const now = Date.now();
  if (now - (lastTouchAt.get(input.sandboxKey) ?? 0) < TOUCH_THROTTLE_MS) {
    return;
  }
  lastTouchAt.set(input.sandboxKey, now);
  await touchSandbox(db, input);
}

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

export async function setSandboxBackup(
  db: TenantDb,
  sandboxKey: string,
  backupJson: string | null,
): Promise<void> {
  await db
    .update(sandboxes)
    .set({ backupJson })
    .where(eq(sandboxes.sandboxKey, sandboxKey));
}

export async function dropBackup(
  env: Pick<Env, "BACKUP_BUCKET">,
  db: TenantDb,
  sandboxKey: string,
): Promise<void> {
  const row = await getSandboxRow(db, sandboxKey).catch(() => null);
  if (!row?.backupJson) return;
  await Promise.all([
    deleteBackupObjects(env, row.backupJson),
    setSandboxBackup(db, sandboxKey, null),
  ]);
}

export async function listSandboxes(db: TenantDb): Promise<SandboxRow[]> {
  return (await db
    .select()
    .from(sandboxes)
    .orderBy(desc(sandboxes.lastUsedAt))) as SandboxRow[];
}

export async function getSandboxRow(
  db: TenantDb,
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
  db: TenantDb,
  sandboxKey: string,
): Promise<void> {
  lastTouchAt.delete(sandboxKey);
  await db.delete(sandboxes).where(eq(sandboxes.sandboxKey, sandboxKey));
}

export async function listExpiredSandboxes(
  db: TenantDb,
  now: Date,
): Promise<Array<{ sandboxKey: string }>> {
  const idleBefore = new Date(
    now.getTime() - SANDBOX_IDLE_TTL_MS,
  ).toISOString();
  const abandonedBefore = new Date(
    now.getTime() - SANDBOX_MAX_IDLE_MS,
  ).toISOString();

  return db
    .select({ sandboxKey: sandboxes.sandboxKey })
    .from(sandboxes)
    .where(
      or(
        and(lt(sandboxes.lastUsedAt, idleBefore), isNull(sandboxes.backupJson)),
        lt(sandboxes.lastUsedAt, abandonedBefore),
      ),
    );
}
