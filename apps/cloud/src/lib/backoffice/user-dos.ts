import { and, count, desc, eq, inArray, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import * as control from "../../db/control/schema";
import { errorMessage } from "../log";
import {
  listNamespaceObjects,
  resolveNamespaceId,
} from "./cf-durable-objects";

export interface UserDataObjectStatus {
  userId: string;
  email: string;
  createdAt: string;
  // The Cloudflare Durable Object id (hex) for this user's UserData DO —
  // usable directly in the dashboard / wrangler.
  doId: string;
  // The DO's /debug/status payload, or an error string if the DO could
  // not be reached.
  status: unknown;
}

export interface UserDataObjectListResult {
  count: number;
  scannedUsers: number;
  items: UserDataObjectStatus[];
}

// Durable Objects can't be enumerated by the platform, so the list of user
// DOs is reconstructed from the control-DB user table — every UserData DO
// is named idFromName(user.id). For each user we fetch the DO's read-only
// /debug/status, with bounded concurrency to stay under the subrequest cap.
const DO_FETCH_CONCURRENCY = 10;

export async function listUserDataObjects(input: {
  controlDb: D1Database;
  userData: Env["UserData"];
  limit: number;
}): Promise<UserDataObjectListResult> {
  const db = drizzle(input.controlDb, { schema: control });
  const users = await db.query.user.findMany({
    columns: { id: true, email: true, createdAt: true },
    orderBy: [desc(control.user.createdAt)],
    limit: input.limit,
  });

  const items: UserDataObjectStatus[] = new Array(users.length);
  let cursor = 0;

  async function worker(): Promise<void> {
    for (let index = cursor++; index < users.length; index = cursor++) {
      const user = users[index]!;
      const doId = input.userData.idFromName(user.id);
      items[index] = {
        userId: user.id,
        email: user.email,
        createdAt: user.createdAt.toISOString(),
        doId: doId.toString(),
        status: await fetchDebugStatus(input.userData, doId),
      };
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(DO_FETCH_CONCURRENCY, users.length) }, worker),
  );

  return { count: items.length, scannedUsers: users.length, items };
}

export interface AllUserDataObjectsItem {
  doId: string;
  hasStoredData: boolean;
  // Owner reconstructed by reverse-mapping control users through
  // idFromName; null when no live user hashes to this DO id (orphan).
  userId: string | null;
  email: string | null;
  status: unknown;
}

export interface AllUserDataObjectsResult {
  namespaceId: string;
  totalObjects: number;
  ownedObjects: number;
  orphanObjects: number;
  truncated: boolean;
  items: AllUserDataObjectsItem[];
}

// List EVERY DO in the UserData namespace via the Cloudflare REST API
// (empty or not, owner or not), then annotate each with its owning user by
// reverse-mapping control users through idFromName. `withStatus` also
// fetches each DO's /debug/status (one subrequest per DO — off by default).
export async function listAllUserDataObjects(input: {
  controlDb: D1Database;
  userData: Env["UserData"];
  env: Pick<Env, "CF_ACCOUNT_ID" | "CF_API_TOKEN">;
  limit: number;
  withStatus?: boolean;
}): Promise<AllUserDataObjectsResult> {
  const namespaceId = await resolveNamespaceId(input.env, "UserData");
  const { objects, truncated } = await listNamespaceObjects(
    input.env,
    namespaceId,
    input.limit,
  );

  // Attribute the page's DO ids via the indexed do_id column — an
  // O(page) lookup, not a hash of every user. (Users whose do_id hasn't
  // been backfilled yet fall through as orphans; run the backfill once.)
  const db = drizzle(input.controlDb, { schema: control });
  const pageIds = objects.map((object) => object.id);
  const owners = pageIds.length
    ? await db.query.user.findMany({
        columns: { id: true, email: true, doId: true },
        where: inArray(control.user.doId, pageIds),
      })
    : [];
  const ownerByDoId = new Map<string, { id: string; email: string }>();
  for (const owner of owners) {
    if (owner.doId) ownerByDoId.set(owner.doId, owner);
  }

  const items: AllUserDataObjectsItem[] = new Array(objects.length);
  let cursor = 0;
  async function worker(): Promise<void> {
    for (let index = cursor++; index < objects.length; index = cursor++) {
      const object = objects[index]!;
      const owner = ownerByDoId.get(object.id) ?? null;
      items[index] = {
        doId: object.id,
        hasStoredData: object.hasStoredData,
        userId: owner?.id ?? null,
        email: owner?.email ?? null,
        status: input.withStatus
          ? await fetchDebugStatusById(input.userData, object.id)
          : undefined,
      };
    }
  }
  await Promise.all(
    Array.from(
      { length: Math.min(DO_FETCH_CONCURRENCY, objects.length) },
      worker,
    ),
  );

  const ownedObjects = items.filter((item) => item.userId !== null).length;
  return {
    namespaceId,
    totalObjects: items.length,
    ownedObjects,
    orphanObjects: items.length - ownedObjects,
    truncated,
    items,
  };
}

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

export type DeleteUserDataObjectResult =
  | { deleted: true }
  | { deleted: false; reason: string };

// Wipe an orphan DO's storage. Refuses (server-side) if any live user owns
// this do_id, so an admin can't accidentally delete a real user's data —
// the orphan classification is not trusted from the client.
export async function deleteUserDataObject(input: {
  controlDb: D1Database;
  userData: Env["UserData"];
  doId: string;
}): Promise<DeleteUserDataObjectResult> {
  const db = drizzle(input.controlDb, { schema: control });
  const [owner] = await db
    .select({ email: control.user.email })
    .from(control.user)
    .where(eq(control.user.doId, input.doId))
    .limit(1);
  if (owner) {
    return {
      deleted: false,
      reason: `DO is owned by live user ${owner.email}; refusing to delete`,
    };
  }

  try {
    const stub = input.userData.get(input.userData.idFromString(input.doId));
    const res = await stub.fetch("http://user-data/debug/delete", {
      method: "POST",
    });
    if (!res.ok) {
      return { deleted: false, reason: `delete failed: ${res.status}` };
    }
    return { deleted: true };
  } catch (error) {
    return { deleted: false, reason: errorMessage(error) };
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
