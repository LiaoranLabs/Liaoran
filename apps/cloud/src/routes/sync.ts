import type { Context } from "hono";
import { Hono } from "hono";
import { getAuthedUser } from "../lib/auth";
import type { RouteEnv } from "../lib/with-auth";

export const syncRouter = new Hono<{ Bindings: RouteEnv }>();
const SYNC_PUSH_BODY_BYTES = 1_000_000;

class SyncPushTooLargeError extends Error {}

async function readPushBody(request: Request): Promise<Uint8Array> {
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > SYNC_PUSH_BODY_BYTES) {
    throw new SyncPushTooLargeError();
  }
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > SYNC_PUSH_BODY_BYTES) {
      await reader.cancel();
      throw new SyncPushTooLargeError();
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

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
  try {
    return stub.fetch(await build(user.id));
  } catch (error) {
    if (error instanceof SyncPushTooLargeError) {
      return c.json({ error: "sync push body exceeds the encoded size limit" }, 413);
    }
    throw error;
  }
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
      body: await readPushBody(c.req.raw),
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
