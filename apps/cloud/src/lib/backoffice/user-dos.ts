import { and, count, eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import * as control from "../../db/control/schema";
import { errorMessage } from "../log";

// Namespace-wide DO enumeration (the old "Load user DOs" panel, orphan
// discovery + cleanup via the account-scoped Cloudflare API) was removed
// deliberately: every UserData access is keyed by a control-DB user id
// that exists first, there is no user-deletion flow, and provision writes
// do_id — so orphan DOs can only come from historical garbage or a future
// keying bug, not ongoing operation. If an audit is ever needed, rebuild
// from git history (lib/backoffice/cf-durable-objects.ts).

export interface BackfillDoIdResult {
  updated: number;
  remaining: number;
}

// One-time (idempotent) fill of the do_id column for users created before it
// existed. Processes up to `limit` null-do_id rows per call; call until
// remaining is 0.
export async function backfillUserDoIds(input: {
  controlDb: D1Database;
  userData: Env["UserData"];
  limit: number;
}): Promise<BackfillDoIdResult> {
  const db = drizzle(input.controlDb, { schema: control });
  const pending = await db.query.user.findMany({
    columns: { id: true },
    where: isNull(control.user.doId),
    limit: input.limit,
  });

  for (const user of pending) {
    await db
      .update(control.user)
      .set({ doId: input.userData.idFromName(user.id).toString() })
      .where(and(eq(control.user.id, user.id), isNull(control.user.doId)));
  }

  const [row] = await db
    .select({ remaining: count() })
    .from(control.user)
    .where(isNull(control.user.doId));
  return { updated: pending.length, remaining: row?.remaining ?? 0 };
}

export type WipeUserDataObjectResult =
  | { wiped: true }
  | { wiped: false; reason: string };

// Wipe a LIVE user's UserData DO storage — deliberately destructive.
// Business rows, sync state, and
// alarms are all removed; the next request re-runs init.sql on the empty
// store and every client replica re-bootstraps through the generation
// mismatch. Requires the user to exist so a mistyped id cannot silently
// create-and-wipe a fresh DO.
export async function wipeUserDataObject(input: {
  controlDb: D1Database;
  userData: Env["UserData"];
  userId: string;
}): Promise<WipeUserDataObjectResult> {
  const db = drizzle(input.controlDb, { schema: control });
  const [owner] = await db
    .select({ id: control.user.id })
    .from(control.user)
    .where(eq(control.user.id, input.userId))
    .limit(1);
  if (!owner) {
    return { wiped: false, reason: "unknown user" };
  }

  const wiped = await wipeAndAwaitFreshStore(input.userData, input.userId);
  if (!wiped.ok) return { wiped: false, reason: wiped.reason };
  // No marker needed: the emptied store IS the signal — the next
  // sign-in sees zero agents and re-runs factory provisioning
  // (see ensureLoginProvisioned).
  return { wiped: true };
}

/** Wipe the DO's storage. The instance keeps serving after deleteAll
 * (no self-abort — see handleDebugDelete); the follow-up probe re-runs
 * init.sql on the emptied store and confirms it answers, so success
 * means "empty, initialized, usable NOW" for every caller. */
async function wipeAndAwaitFreshStore(
  userData: Env["UserData"],
  userId: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    const stub = userData.get(userData.idFromName(userId));
    const res = await stub.fetch("http://user-data/debug/delete", {
      method: "POST",
    });
    if (!res.ok) {
      return { ok: false, reason: `wipe failed: ${res.status}` };
    }
    await stub.query("SELECT 1");
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: errorMessage(error) };
  }
}

function fetchDebugStatusById(
  userData: Env["UserData"],
  doIdHex: string,
): Promise<unknown> {
  return fetchDebugStatus(userData, userData.idFromString(doIdHex));
}

// Fetch a single DO's /debug/status by its hex id (used by the inspect
// action for orphans and any object in the all-objects view).
export function getUserDataObjectStatus(
  userData: Env["UserData"],
  doIdHex: string,
): Promise<unknown> {
  return fetchDebugStatusById(userData, doIdHex);
}

async function fetchDebugStatus(
  userData: Env["UserData"],
  doId: DurableObjectId,
): Promise<unknown> {
  try {
    const stub = userData.get(doId);
    const res = await stub.fetch("http://user-data/debug/status");
    if (!res.ok) {
      return { ok: false, error: `debug status ${res.status}` };
    }
    return await res.json();
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}
