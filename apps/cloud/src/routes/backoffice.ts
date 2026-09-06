import type { ControlDatabase } from "../lib/control-db";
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
  getUserDataObjectStatus,
  wipeUserDataObject,
} from "../lib/backoffice/user-dos";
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

function controlDb(c: BackofficeContext): ControlDatabase {
  return c.env.HYPERDRIVE;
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
