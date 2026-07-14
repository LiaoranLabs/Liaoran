import {
  BackofficeSetPlanRequestSchema,
  BackofficeUserListQuerySchema,
} from "@liaoran/shared";
import { Hono } from "hono";
import type { Context } from "hono";

import {
  BackofficeHttpError,
  requireBackofficeAdmin,
  type BackofficeAdmin,
} from "../lib/backoffice/admin";
import {
  getBackofficeUserDetail,
  listBackofficeUsers,
  setBackofficeUserPlanOverride,
} from "../lib/backoffice/service";
import {
  backfillUserDoIds,
  deleteUserDataObject,
  getUserDataObjectStatus,
  listUserDataObjectsPage,
  wipeUserDataObject,
} from "../lib/backoffice/user-dos";
import { CfApiError } from "../lib/backoffice/cf-durable-objects";
import { purgeSandbox } from "../agent/sandbox/provision";
import { listSandboxes } from "../agent/sandbox/registry";
import { getUserDataManager } from "../lib/user-data-manager";
import { getUserDb } from "../lib/user-db";

type BackofficeBindings = { Bindings: Env };
type BackofficeContext = Context<BackofficeBindings>;

export const backofficeRouter = new Hono<BackofficeBindings>();

async function parseOr422<T>(
  c: BackofficeContext,
  fn: () => T | Promise<T>,
): Promise<T | Response> {
  try {
    return await fn();
  } catch (error) {
    if (
      error instanceof SyntaxError ||
      (error && typeof error === "object" && "issues" in error)
    ) {
      return c.json({ error: "Invalid backoffice request" }, 422);
    }
    throw error;
  }
}

function isResponse(value: unknown): value is Response {
  return value instanceof Response;
}

function withBackofficeAdmin(
  handler: (c: BackofficeContext, actor: BackofficeAdmin) => Promise<Response>,
) {
  return async (c: BackofficeContext) => {
    try {
      const actor = await requireBackofficeAdmin(c.env, c.req.raw.headers);
      return await handler(c, actor);
    } catch (error) {
      if (error instanceof BackofficeHttpError) {
        return c.json({ error: error.message }, error.status);
      }
      throw error;
    }
  };
}

function controlDb(c: BackofficeContext): D1Database {
  return c.env.liaoran_control;
}

function requiredParam(c: BackofficeContext, name: string): string {
  const value = c.req.param(name);
  if (!value) throw new BackofficeHttpError(404, "backoffice route not found");
  return value;
}

backofficeRouter.get(
  "/me",
  withBackofficeAdmin(async (c, actor) =>
    c.json({ admin: true, email: actor.email }),
  ),
);

backofficeRouter.get(
  "/users",
  withBackofficeAdmin(async (c) => {
    const query = await parseOr422(c, () =>
      BackofficeUserListQuerySchema.parse(c.req.query()),
    );
    if (isResponse(query)) return query;

    return c.json(
      await listBackofficeUsers({
        controlDb: controlDb(c),
        env: c.env,
        query,
      }),
    );
  }),
);

// Debug: page through EVERY DO in the UserData namespace via the Cloudflare
// SDK (orphans included), annotated with owner. Cursor-paginated: pass
// ?cursor= from the previous page's nextCursor. Admin-only.
backofficeRouter.get(
  "/user-dos/all",
  withBackofficeAdmin(async (c) => {
    const requested = Number(c.req.query("limit"));
    // CF caps a page at 1000 objects; larger namespaces are reached by
    // following nextCursor.
    const pageSize = Number.isFinite(requested)
      ? Math.min(Math.max(Math.trunc(requested), 1), 1000)
      : 1000;
    const cursor = c.req.query("cursor") || undefined;
    const withStatus = c.req.query("status") === "1";
    try {
      return c.json(
        await listUserDataObjectsPage({
          controlDb: controlDb(c),
          userData: c.env.UserData,
          env: c.env,
          pageSize,
          cursor,
          withStatus,
        }),
      );
    } catch (error) {
      if (error instanceof CfApiError) {
        return c.json({ error: error.message }, 502);
      }
      throw error;
    }
  }),
);

// Backfill do_id for users created before the column existed. Idempotent;
// call until { remaining: 0 }. Admin-only.
backofficeRouter.post(
  "/user-dos/backfill",
  withBackofficeAdmin(async (c) => {
    const requested = Number(c.req.query("limit"));
    const limit = Number.isFinite(requested)
      ? Math.min(Math.max(Math.trunc(requested), 1), 5000)
      : 1000;
    return c.json(
      await backfillUserDoIds({
        controlDb: controlDb(c),
        userData: c.env.UserData,
        limit,
      }),
    );
  }),
);

// Debug: inspect one DO by its raw hex id (works for orphans too). Admin-only.
backofficeRouter.get(
  "/user-dos/:doId/status",
  withBackofficeAdmin(async (c) => {
    const doId = requiredParam(c, "doId");
    if (!/^[0-9a-f]{64}$/i.test(doId)) {
      return c.json({ error: "invalid DO id" }, 400);
    }
    return c.json({
      status: await getUserDataObjectStatus(c.env.UserData, doId),
    });
  }),
);

// Delete an orphan DO's storage. Refuses if the DO belongs to a live user.
// Admin-only and destructive.
backofficeRouter.delete(
  "/user-dos/:doId",
  withBackofficeAdmin(async (c) => {
    const doId = requiredParam(c, "doId");
    if (!/^[0-9a-f]{64}$/i.test(doId)) {
      return c.json({ error: "invalid DO id" }, 400);
    }
    const result = await deleteUserDataObject({
      controlDb: controlDb(c),
      userData: c.env.UserData,
      doId,
    });
    if (!result.deleted) {
      return c.json({ error: result.reason }, 409);
    }
    return c.json({ deleted: true });
  }),
);

backofficeRouter.get(
  "/users/:userId",
  withBackofficeAdmin(async (c) =>
    c.json(
      await getBackofficeUserDetail({
        controlDb: controlDb(c),
        env: c.env,
        userId: requiredParam(c, "userId"),
      }),
    ),
  ),
);

// Wipe one live user's entire UserData DO: business rows, sync state, and
// alarms. Admin-only and destructive — the store re-initializes empty on the
// next request and every client replica re-bootstraps.
backofficeRouter.post(
  "/users/:userId/wipe-data",
  withBackofficeAdmin(async (c) => {
    const result = await wipeUserDataObject({
      controlDb: controlDb(c),
      userData: c.env.UserData,
      userId: requiredParam(c, "userId"),
    });
    if (!result.wiped) {
      return c.json({ error: result.reason }, 409);
    }
    return c.json({ wiped: true });
  }),
);

backofficeRouter.post(
  "/users/:userId/entitlement-override",
  withBackofficeAdmin(async (c) => {
    const body = await parseOr422(c, async () =>
      BackofficeSetPlanRequestSchema.parse(await c.req.json()),
    );
    if (isResponse(body)) return body;

    return c.json(
      await setBackofficeUserPlanOverride({
        controlDb: controlDb(c),
        env: c.env,
        userId: requiredParam(c, "userId"),
        plan: body.plan,
      }),
    );
  }),
);

// Sandbox workbenches a user has created (registry rows: project
// attribution, snapshot presence, last activity). Admin-only. The
// registry lives in the user's DB now, so both routes are addressed
// per user — there is no global sandbox listing, and a bare
// sandboxKey (an opaque hash) can no longer be reverse-mapped to its
// owner. Accepted tradeoff: ops holding only a key can destroy the
// container DO directly by name; the registry row self-reaps via
// the lazy GC.
backofficeRouter.get(
  "/users/:userId/sandboxes",
  withBackofficeAdmin(async (c) => {
    const db = await getUserDb(
      requiredParam(c, "userId"),
      getUserDataManager(c.env),
    );
    return c.json(await listSandboxes(db));
  }),
);

// Full cleanup of one workbench: container + registry row + R2
// snapshot objects. Admin-only and destructive (nothing restorable).
backofficeRouter.delete(
  "/users/:userId/sandboxes/:sandboxKey",
  withBackofficeAdmin(async (c) => {
    const db = await getUserDb(
      requiredParam(c, "userId"),
      getUserDataManager(c.env),
    );
    await purgeSandbox(c.env, db, requiredParam(c, "sandboxKey"));
    return c.json({ purged: true });
  }),
);
