import {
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
} from "../lib/backoffice/service";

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
