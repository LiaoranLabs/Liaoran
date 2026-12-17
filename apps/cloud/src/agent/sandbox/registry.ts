import { and, desc, eq, isNull, lt, or } from "drizzle-orm";
import {
  DEFAULT_SANDBOX_INSTANCE,
  SANDBOX_INSTANCE_TYPES,
  type SandboxInstanceType,
} from "@liaoran/shared/agent/sandbox-instances";
import type { TenantDb } from "../../db";
import { sandboxes, userPreferences } from "../../db/schema/tenant";
import { deleteBackup } from "./backups";

export const SANDBOX_IDLE_TTL_MS = 24 * 3600_000;
export const SANDBOX_MAX_IDLE_MS = 30 * 24 * 3600_000;
const INSTANCE_PREFERENCE_KEY = "sandbox:instance";

export async function getSandboxInstancePreference(
  db: TenantDb,
): Promise<SandboxInstanceType> {
  const [row] = await db
    .select({ value: userPreferences.value })
    .from(userPreferences)
    .where(eq(userPreferences.key, INSTANCE_PREFERENCE_KEY))
    .limit(1);
  return SANDBOX_INSTANCE_TYPES.find((type) => type === row?.value) ?? DEFAULT_SANDBOX_INSTANCE;
}

export async function setSandboxInstancePreference(
  db: TenantDb,
  instanceType: SandboxInstanceType,
) {
  const preference = { value: instanceType, updatedAt: new Date().toISOString() };
  await db
    .insert(userPreferences)
    .values({ key: INSTANCE_PREFERENCE_KEY, ...preference })
    .onConflictDoUpdate({
      target: [userPreferences.tenantKey, userPreferences.key],
      set: preference,
    });
}

export interface SandboxRow {
  sandboxKey: string;
  backupJson: string | null;

  createdAt: string;
  lastUsedAt: string;
}

export async function touchSandbox(
  db: TenantDb,
  sandboxKey: string,
): Promise<void> {
  const now = new Date().toISOString();
  await db
    .insert(sandboxes)
    .values({ sandboxKey, createdAt: now, lastUsedAt: now })
    .onConflictDoUpdate({
      target: [sandboxes.tenantKey, sandboxes.sandboxKey],
      set: { lastUsedAt: now },
    });
}

const lastTouchAt = new Map<string, number>();
const TOUCH_THROTTLE_MS = 30_000;

export async function touchSandboxThrottled(
  db: TenantDb,
  sandboxKey: string,
): Promise<void> {
  const now = Date.now();
  if (now - (lastTouchAt.get(sandboxKey) ?? 0) < TOUCH_THROTTLE_MS) return;
  await touchSandbox(db, sandboxKey);
  lastTouchAt.set(sandboxKey, now);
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
  if (id) await deleteBackup(env.BACKUP_BUCKET, id);
}

export async function setSandboxBackup(
  db: TenantDb,
  row: Pick<SandboxRow, "sandboxKey" | "createdAt" | "backupJson">,
  backupJson: string | null,
): Promise<boolean> {
  const expected = row.backupJson === null
    ? isNull(sandboxes.backupJson)
    : eq(sandboxes.backupJson, row.backupJson);
  const [updated] = await db
    .update(sandboxes)
    .set({ backupJson })
    .where(and(
      eq(sandboxes.sandboxKey, row.sandboxKey),
      eq(sandboxes.createdAt, row.createdAt),
      expected,
    ))
    .returning({ sandboxKey: sandboxes.sandboxKey });
  return updated != null;
}

export async function removeSandboxRow(
  env: Pick<Env, "BACKUP_BUCKET">,
  db: TenantDb,
  sandboxKey: string,
): Promise<void> {
  const [removed] = await db
    .delete(sandboxes)
    .where(eq(sandboxes.sandboxKey, sandboxKey))
    .returning({ backupJson: sandboxes.backupJson });
  forgetSandboxTouch(sandboxKey);
  await deleteBackupObjects(env, removed?.backupJson ?? null);
}

export function forgetSandboxTouch(sandboxKey: string) {
  lastTouchAt.delete(sandboxKey);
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
