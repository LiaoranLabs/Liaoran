import { Container } from "@cloudflare/containers";
import { type Sandbox, getSandbox } from "@cloudflare/sandbox";
import { type Context, Hono } from "hono";
import * as schema from "./db/user/schema";
import { UnauthenticatedError, getAuthedUser } from "./lib/auth";
import { createAuth } from "./lib/auth-server";
import { getD1Manager } from "./lib/d1-manager";
import { provisionUser } from "./lib/provision";
import { UserNotProvisionedError, getUserDb } from "./lib/user-db";

export { Sandbox } from "@cloudflare/sandbox";
export { LocalD1Vault } from "./local-d1";

export class AgentContainer extends Container {
  defaultPort = 8080;
  sleepAfter = "5m";
}

type Env = {
  AGENT_CONTAINER: DurableObjectNamespace<AgentContainer>;
  Sandbox: DurableObjectNamespace<Sandbox>;
  LOCAL_D1: DurableObjectNamespace<
    import("./local-d1").LocalD1Vault
  >;
  liaoran_test: D1Database;
  liaoran_control: D1Database;
  liaoran_artifacts: R2Bucket;
  ASSETS: Fetcher;
  CF_ACCOUNT_ID: string;
  CF_API_TOKEN?: string;
  IS_DEV?: string;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
};

const app = new Hono<{ Bindings: Env }>();

app.get("/health", (c) =>
  c.json({ ok: true, source: "worker", ts: Date.now() }),
);

app.get("/container/health", async (c) => {
  const id = c.env.AGENT_CONTAINER.idFromName("singleton");
  const stub = c.env.AGENT_CONTAINER.get(id);
  return stub.fetch(new Request("http://container/health"));
});

// Better-Auth handles its full set of routes at /api/auth/*: signup,
// signin, signout, OAuth callback, session, etc.
app.on(["GET", "POST"], "/api/auth/*", (c) =>
  createAuth(c.env).handler(c.req.raw),
);

// Tiny browser-side launcher for OAuth flows. The state cookie BA sets
// during sign-in/social must live in the same browser that gets
// redirected back from GitHub, so the POST has to happen client-side.
// Strictly a spike convenience — apps/web replaces this with a real
// signin component using better-auth's client SDK.
app.get("/signin/:provider{[a-z]+}", (c) => {
  const provider = c.req.param("provider");
  return c.html(`<!doctype html>
<title>Sign in with ${provider}</title>
<button id="go" style="font:14px system-ui;padding:8px 16px">Sign in with ${provider}</button>
<pre id="out" style="font:12px ui-monospace;color:#666;margin-top:1em"></pre>
<script>
document.getElementById('go').onclick = async () => {
  const out = document.getElementById('out');
  out.textContent = 'requesting auth url...';
  try {
    const res = await fetch('/api/auth/sign-in/social', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: ${JSON.stringify(provider)}, callbackURL: '/' }),
      credentials: 'include',
    });
    const data = await res.json();
    if (!res.ok || !data.url) {
      out.textContent = 'sign-in failed: ' + JSON.stringify(data);
      return;
    }
    window.location.href = data.url;
  } catch (e) {
    out.textContent = 'error: ' + e.message;
  }
};
</script>`);
});

type AppCtx = Context<{ Bindings: Env }>;

async function withAuthedUserDb(
  c: AppCtx,
  fn: (
    userId: string,
    db: Awaited<ReturnType<typeof getUserDb>>,
  ) => Promise<Response>,
): Promise<Response> {
  let user: Awaited<ReturnType<typeof getAuthedUser>>;
  try {
    user = await getAuthedUser(c.env, c.req.raw.headers);
  } catch (e) {
    if (e instanceof UnauthenticatedError) {
      return c.json({ ok: false, error: e.message }, 401);
    }
    throw e;
  }

  const d1 = getD1Manager(c.env);
  let db: Awaited<ReturnType<typeof getUserDb>>;
  try {
    db = await getUserDb(user.id, c.env.liaoran_control, d1);
  } catch (e) {
    // First protected request after signup: lazy-provision the user's
    // D1, then retry the lookup. ON CONFLICT DO NOTHING in
    // provisionUser tolerates Better-Auth having already inserted the
    // user row.
    if (e instanceof UserNotProvisionedError) {
      await provisionUser(c.env.liaoran_control, d1, {
        userId: user.id,
        email: user.email,
        name: user.name,
      });
      db = await getUserDb(user.id, c.env.liaoran_control, d1);
    } else {
      throw e;
    }
  }
  return await fn(user.id, db);
}

app.post("/tasks", (c) =>
  withAuthedUserDb(c, async (_userId, db) => {
    const body = await c.req.json<{ title?: unknown }>();
    if (typeof body.title !== "string" || body.title.length === 0) {
      return c.json({ ok: false, error: "title required" }, 400);
    }
    // Defaults: id via $defaultFn, status="inbox", createdAt via SQL
    // datetime('now'). RETURNING gives us the row back with defaults
    // populated.
    const [task] = await db
      .insert(schema.tasks)
      .values({ title: body.title })
      .returning();
    return c.json({ ok: true, task });
  }),
);

app.get("/tasks", (c) =>
  withAuthedUserDb(c, async (_userId, db) => {
    const rows = await db.select().from(schema.tasks);
    return c.json({ ok: true, tasks: rows });
  }),
);

app.put("/artifacts/:key{.+}", async (c) => {
  const key = c.req.param("key");
  const body = await c.req.arrayBuffer();
  await c.env.liaoran_artifacts.put(key, body, {
    httpMetadata: {
      contentType: c.req.header("content-type") ?? "application/octet-stream",
    },
  });
  return c.json({ ok: true, key, size: body.byteLength });
});

app.get("/artifacts/:key{.+}", async (c) => {
  const key = c.req.param("key");
  const obj = await c.env.liaoran_artifacts.get(key);
  if (!obj) return c.json({ ok: false, error: "not found" }, 404);
  return new Response(obj.body, {
    headers: {
      "content-type":
        obj.httpMetadata?.contentType ?? "application/octet-stream",
      "x-r2-etag": obj.etag,
    },
  });
});

app.post("/admin/provision", async (c) => {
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

app.get("/sandbox/echo", async (c) => {
  const sandbox = getSandbox(c.env.Sandbox, "spike-session");
  const sh = await sandbox.exec("echo hello from sandbox");
  const py = await sandbox.exec('python3 -c "print(40 + 2)"');
  return c.json({
    ok: sh.success && py.success,
    shell: { stdout: sh.stdout.trim(), exitCode: sh.exitCode },
    python: { stdout: py.stdout.trim(), exitCode: py.exitCode },
  });
});

// Fallback to apps/web's static bundle. wrangler.jsonc declares
// run_worker_first=true with single-page-application not_found_handling,
// so any non-API path lands here and gets served from ../web/dist
// (or falls through to index.html for client-side routes).
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
