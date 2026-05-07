/**
 * Per-user realtime helpers, talking to the user's UserRoom DO.
 *
 * /ws upgrades a WebSocket to the user's UserRoom (DO Hibernation API
 * keeps idle connections cheap). /api/me/broadcast lets server-side
 * code (or the user themselves) push messages to all of the user's
 * open WebSockets.
 */
import { Hono } from "hono";
import { getAuthedUser } from "../lib/auth";
import type { RouteEnv } from "../lib/with-auth";

export const meRouter = new Hono<{ Bindings: RouteEnv }>();

meRouter.get("/ws", async (c) => {
  if (c.req.header("upgrade") !== "websocket") {
    return c.text("Expected WebSocket upgrade", 426);
  }
  let user: Awaited<ReturnType<typeof getAuthedUser>>;
  try {
    user = await getAuthedUser(c.env, c.req.raw.headers);
  } catch {
    return c.text("auth required", 401);
  }
  const id = c.env.UserRoom.idFromName(user.id);
  const stub = c.env.UserRoom.get(id);
  return stub.fetch(new Request("http://room/connect", c.req.raw));
});

meRouter.post("/api/me/broadcast", async (c) => {
  let user: Awaited<ReturnType<typeof getAuthedUser>>;
  try {
    user = await getAuthedUser(c.env, c.req.raw.headers);
  } catch {
    return c.json({ error: "auth required" }, 401);
  }
  const body = await c.req.text();
  const id = c.env.UserRoom.idFromName(user.id);
  const stub = c.env.UserRoom.get(id);
  const res = await stub.fetch(
    new Request("http://room/broadcast", { method: "POST", body }),
  );
  return res;
});
