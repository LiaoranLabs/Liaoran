/**
 * Per-user realtime helpers, talking to the user's UserOpLog DO.
 *
 * /ws upgrades a WebSocket to the user's UserOpLog (DO Hibernation API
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
  // Header auth first (cookie / Authorization). Fall back to ?token=
  // for RN clients that can't attach custom headers to the WebSocket
  // constructor — the token still rides over TLS but does appear in
  // request logs, so prefer headers when the runtime allows.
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
  const id = c.env.UserOpLog.idFromName(user.id);
  const stub = c.env.UserOpLog.get(id);
  return stub.fetch(new Request("http://user-oplog/connect", c.req.raw));
});

meRouter.post("/api/me/broadcast", async (c) => {
  let user: Awaited<ReturnType<typeof getAuthedUser>>;
  try {
    user = await getAuthedUser(c.env, c.req.raw.headers);
  } catch {
    return c.json({ error: "auth required" }, 401);
  }
  const body = await c.req.text();
  const id = c.env.UserOpLog.idFromName(user.id);
  const stub = c.env.UserOpLog.get(id);
  const res = await stub.fetch(
    new Request("http://user-oplog/broadcast", { method: "POST", body }),
  );
  return res;
});
