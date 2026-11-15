import { Hono } from "hono";
import { getAuthedUser } from "../lib/auth";
import type { RouteEnv } from "../lib/with-auth";
import { ACTOR_USER_ID_HEADER, resolveTenantContext } from "../lib/tenant-context";
import { SYNC_USER_ID_HEADER } from "../user-data";

export const meRouter = new Hono<{ Bindings: RouteEnv }>();

meRouter.get("/ws", async (c) => {
  if (c.req.header("upgrade") !== "websocket") {
    return c.text("Expected WebSocket upgrade", 426);
  }

  let headers = c.req.raw.headers;
  if (!headers.get("authorization")) {
    const token = c.req.query("token");
    if (token) {
      headers = new Headers(headers);
      headers.set("authorization", `Bearer ${token}`);
    }
  }
  let user: Awaited<ReturnType<typeof getAuthedUser>>;
  try {
    user = await getAuthedUser(c.env, headers);
  } catch {
    return c.text("auth required", 401);
  }
  const context = await resolveTenantContext(c.env, c.req.raw, user);
  const stub = c.env.UserData.get(c.env.UserData.idFromName(context.tenantId));
  const request = new Request("http://user-data/connect", c.req.raw);
  request.headers.set(SYNC_USER_ID_HEADER, context.tenantId);
  request.headers.set(ACTOR_USER_ID_HEADER, user.id);
  return stub.fetch(request);
});
