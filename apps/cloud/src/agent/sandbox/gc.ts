
import { log } from "../../lib/log";
import type { UserDb } from "../../lib/user-db";
import { destroySandbox } from "./provision";
import { listExpiredSandboxes } from "./registry";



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
