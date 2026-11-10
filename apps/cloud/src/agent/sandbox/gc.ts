import type { TenantDb } from "../../db";
import { log } from "../../lib/log";
import { purgeSandbox } from "./provision";
import { listExpiredSandboxes } from "./registry";

const lastSweepAt = new Map<string, number>();
const SWEEP_THROTTLE_MS = 10 * 60_000;

export async function sweepUserSandboxes(
  env: Pick<Env, "Sandbox" | "BACKUP_BUCKET">,
  db: TenantDb,
  userId: string,
): Promise<void> {
  const now = Date.now();
  if (now - (lastSweepAt.get(userId) ?? 0) < SWEEP_THROTTLE_MS) return;
  lastSweepAt.set(userId, now);
  const rows = await listExpiredSandboxes(db, new Date()).catch(() => []);
  await Promise.all(
    rows.map((row) =>
      purgeSandbox(env, db, row.sandboxKey).catch((error) => {
        log.error("sandbox", "lazy sweep purge failed", error, {
          sandboxKey: row.sandboxKey,
        });
      }),
    ),
  );
}
