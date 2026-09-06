import type { ControlDatabase } from "../control-db";
import { and, count, eq, isNull } from "drizzle-orm";
import { drizzle } from "../control-db";

import * as control from "../../db/control/schema";
import { errorMessage } from "../log";

export interface BackfillDoIdResult {
  updated: number;
  remaining: number;
}

export async function backfillUserDoIds(input: {
  controlDb: ControlDatabase;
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

export async function wipeUserDataObject(input: {
  controlDb: ControlDatabase;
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

  return { wiped: true };
}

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
