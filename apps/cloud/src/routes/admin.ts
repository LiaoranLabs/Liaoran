/**
 * Admin ops. Currently only /admin/provision, which lazily creates the
 * per-user D1 database for a freshly-signed-up user. Unauthenticated by
 * design — meant to be called by the auth flow before withAuthedUserDb
 * could ever succeed.
 */
import { Hono } from "hono";
import { getD1Manager } from "../lib/d1-manager";
import { provisionUser } from "../lib/provision";
import type { RouteEnv } from "../lib/with-auth";

export const adminRouter = new Hono<{ Bindings: RouteEnv }>();

adminRouter.post("/admin/provision", async (c) => {
  const body = await c.req.json<{
    userId?: unknown;
    email?: unknown;
    name?: unknown;
  }>();
  if (
    typeof body.userId !== "string" ||
    typeof body.email !== "string" ||
    typeof body.name !== "string"
  ) {
    return c.json(
      { ok: false, error: "userId, email, name (all strings) required" },
      400,
    );
  }
  try {
    const result = await provisionUser(
      c.env.liaoran_control,
      getD1Manager(c.env),
      { userId: body.userId, email: body.email, name: body.name },
    );
    return c.json({ ok: true, ...result });
  } catch (e) {
    return c.json({ ok: false, error: (e as Error).message }, 500);
  }
});
