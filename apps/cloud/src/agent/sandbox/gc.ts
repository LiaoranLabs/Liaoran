/**
 * Lazy per-user GC: sweep the caller's expired workbenches when they
 * list sandboxes (settings page load). No global cron — the cost
 * backstops don't depend on this sweep: containers self-sleep (no
 * charge while stopped) and R2 snapshot objects die to the bucket's
 * 31d lifecycle rule. This just clears registry rows + DO storage.
 */
import { log } from "../../lib/log";
import type { UserDb } from "../../lib/user-db";
import { destroySandbox } from "./provision";
import { listExpiredSandboxes } from "./registry";

// Expiry moves at 24h/30d granularity; once per 10 minutes per user
// per isolate is already generous.
const lastSweepAt = new Map<string, number>();
const SWEEP_THROTTLE_MS = 10 * 60_000;

export async function sweepUserSandboxes(
  env: Pick<Env, "Sandbox">,
  db: UserDb,
  userId: string,
): Promise<void> {
  const now = Date.now();
  if (now - (lastSweepAt.get(userId) ?? 0) < SWEEP_THROTTLE_MS) return;
  lastSweepAt.set(userId, now);
  const rows = await listExpiredSandboxes(db, new Date()).catch(() => []);
  await Promise.all(
    rows.map((row) =>
      destroySandbox(env, db, row.sandboxKey).catch((error) => {
        log.error("sandbox", "lazy sweep destroy failed", error, {
          sandboxKey: row.sandboxKey,
        });
      }),
    ),
  );
}
