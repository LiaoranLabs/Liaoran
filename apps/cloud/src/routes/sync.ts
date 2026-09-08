import type { Context } from "hono";
import { Hono } from "hono";
import { getAuthedUser } from "../lib/auth";
import type { RouteEnv } from "../lib/with-auth";
import { SYNC_USER_ID_HEADER } from "../user-data";

export const syncRouter = new Hono<{ Bindings: RouteEnv }>();
const SYNC_MUTATION_BODY_BYTES = 1_000_000;

class SyncMutationTooLargeError extends Error {}

async function readMutationBody(request: Request): Promise<Uint8Array> {
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > SYNC_MUTATION_BODY_BYTES) {
    throw new SyncMutationTooLargeError();
  }
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > SYNC_MUTATION_BODY_BYTES) {
      await reader.cancel();
      throw new SyncMutationTooLargeError();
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
    if (error instanceof SyncMutationTooLargeError) {
      return c.json(
        { error: "sync mutation body exceeds the encoded size limit" },
        413,
      );
    }
    throw error;
  }
}

function forwardParam(c: Context, target: URL, name: string): URL {
  const value = new URL(c.req.url).searchParams.get(name);
  if (value !== null) target.searchParams.set(name, value);
  return target;
}

syncRouter.post("/mutate", (c) =>
  proxyToUserData(c, async (userId) => {
    return new Request(
      forwardParam(c, new URL("http://user-data/sync/mutate"), "schemaHash"),
      {
        method: "POST",
        headers: {
          "content-type": c.req.header("content-type") ?? "application/json",
          [SYNC_USER_ID_HEADER]: userId,
        },
        body: await readMutationBody(c.req.raw),
      },
    );
  }),
);

syncRouter.get("/deltas", (c) =>
  proxyToUserData(c, (userId) => {
    const target = forwardParam(
      c,
      new URL("http://user-data/sync/deltas"),
      "after",
    );
    forwardParam(c, target, "schemaHash");
    forwardParam(c, target, "generation");
    return new Request(target, {
      method: "GET",
      headers: { [SYNC_USER_ID_HEADER]: userId },
    });
  }),
);

syncRouter.get("/bootstrap", (c) =>
  proxyToUserData(c, (userId) => {
    const target = forwardParam(
      c,
      new URL("http://user-data/sync/bootstrap"),
      "schemaHash",
    );
    return new Request(target, {
      method: "GET",
      headers: { [SYNC_USER_ID_HEADER]: userId },
    });
  }),
);
