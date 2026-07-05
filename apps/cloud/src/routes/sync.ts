import type { Context } from "hono";
import { Hono } from "hono";
import { getAuthedUser } from "../lib/auth";
import type { RouteEnv } from "../lib/with-auth";

export const syncRouter = new Hono<{ Bindings: RouteEnv }>();

// Resolve the authenticated user and forward to their UserData DO,
// mapping an unauthenticated request to a 401. Every /sync/* route is a
// thin proxy that only needs the user id and a forwarded request.
async function proxyToUserData(
  c: Context<{ Bindings: RouteEnv }>,
  build: (userId: string) => Request | Promise<Request>,
): Promise<Response> {
  let user: Awaited<ReturnType<typeof getAuthedUser>>;
  try {
    user = await getAuthedUser(c.env, c.req.raw.headers);
  } catch {
    return c.json({ error: "auth required" }, 401);
  }
  const stub = c.env.UserData.get(c.env.UserData.idFromName(user.id));
  return stub.fetch(await build(user.id));
}

// Copy a single query param from the incoming request onto the proxied
// target URL when present.
function forwardParam(c: Context, target: URL, name: string): URL {
  const value = new URL(c.req.url).searchParams.get(name);
  if (value !== null) target.searchParams.set(name, value);
  return target;
}

syncRouter.post("/push", (c) =>
  proxyToUserData(c, async (userId) => {
    return new Request("http://user-data/sync/push", {
      method: "POST",
      headers: {
        "content-type": c.req.header("content-type") ?? "application/json",
        "x-liaoran-user-id": userId,
      },
      body: await c.req.text(),
    });
  }),
);

syncRouter.get("/pull", (c) =>
  proxyToUserData(c, (userId) => {
    const target = forwardParam(c, new URL("http://user-data/sync/pull"), "since");
    forwardParam(c, target, "schemaVersion");
    return new Request(target, {
      method: "GET",
      headers: { "x-liaoran-user-id": userId },
    });
  }),
);

syncRouter.get("/bootstrap", (c) =>
  proxyToUserData(c, (userId) => {
    const target = forwardParam(
      c,
      new URL("http://user-data/sync/bootstrap"),
      "schemaVersion",
    );
    return new Request(target, {
      method: "GET",
      headers: { "x-liaoran-user-id": userId },
    });
  }),
);

syncRouter.get("/bootstrap/dump", (c) =>
  proxyToUserData(c, (userId) => {
    const target = forwardParam(
      c,
      new URL("http://user-data/sync/bootstrap/dump"),
      "key",
    );
    return new Request(target, {
      method: "GET",
      headers: { "x-liaoran-user-id": userId },
    });
  }),
);
