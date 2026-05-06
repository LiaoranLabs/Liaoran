import { Container } from "@cloudflare/containers";
import { type Sandbox, getSandbox } from "@cloudflare/sandbox";
import { Hono } from "hono";
import { getAuthedUser } from "./lib/auth";
import { createAuth } from "./lib/auth-server";
import { getD1Manager } from "./lib/d1-manager";
import { provisionUser } from "./lib/provision";
import { agentsRouter } from "./routes/agents";
import { aiRouter } from "./routes/ai";
import { commentsRouter } from "./routes/comments";
import { inboxExtraRouter } from "./routes/inbox-extra";
import { labelsRouter } from "./routes/labels";
import { liaoranRouter } from "./routes/liaoran";
import { personasRouter } from "./routes/personas";
import { projectsRouter } from "./routes/projects";
import { reviewRouter } from "./routes/review";
import { runsRouter } from "./routes/runs";
import { sectionsRouter } from "./routes/sections";
import { tasksRouter } from "./routes/tasks";
import { toReviewRouter } from "./routes/to-review";
import { usersRouter } from "./routes/users";
import { workspacesRouter } from "./routes/workspaces";

export { Sandbox } from "@cloudflare/sandbox";
export { LocalD1Vault } from "./local-d1";
export { UserRoom } from "./user-room";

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
  UserRoom: DurableObjectNamespace<import("./user-room").UserRoom>;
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

// /ws — Phase 4. Forwards the upgrade to the authenticated user's
// UserRoom DO so the connection lives in DO storage with the
// Hibernation API. Server-side broadcasts go through
// POST /api/me/broadcast which lands on the same DO via stub.fetch.
app.get("/ws", async (c) => {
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

// Server-side broadcast helper. Anything authenticated as the user
// can push a message to all of that user's open WebSockets.
app.post("/api/me/broadcast", async (c) => {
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

app.route("/api/ai", aiRouter);
app.route("/api/users", usersRouter);
app.route("/api/projects", projectsRouter);
app.route("/api/tasks", tasksRouter);
app.route("/api/sections", sectionsRouter);
app.route("/api/labels", labelsRouter);
app.route("/api/comments", commentsRouter);
app.route("/api/workspaces", workspacesRouter);
app.route("/api/runs", runsRouter);
app.route("/api/agents", agentsRouter);
app.route("/api/personas", personasRouter);
app.route("/api/liaoran-runs", liaoranRouter);
app.route("/api/review", reviewRouter);
app.route("/api/inbox", inboxExtraRouter);
app.route("/api/to-review", toReviewRouter);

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

// 2d.1: prove a Node script in the CF Sandbox container can reach
// Ollama on the host and get a real LLM response. Local dev only —
// host.docker.internal won't resolve in deployed sandboxes; prod will
// need a tunnel or hosted LLM in 2d.2.
app.post("/sandbox/test-agent", async (c) => {
  const body = await c.req
    .json<{ model?: string; prompt?: string; baseUrl?: string }>()
    .catch(() => ({}) as Record<string, never>);
  const sandbox = getSandbox(c.env.Sandbox, "spike-session");
  const result = await sandbox.exec("node /app/run-agent.mjs", {
    env: {
      OLLAMA_BASE_URL: body.baseUrl ?? "http://host.docker.internal:11434",
      MODEL: body.model ?? "qwen3.6:35b-a3b-nvfp4",
      PROMPT: body.prompt ?? "Reply with one word.",
    },
  });
  return c.json({
    ok: result.success,
    exitCode: result.exitCode,
    stdout: result.stdout.trim(),
    stderr: result.stderr.trim(),
  });
});

// Fallback to apps/web's static bundle. wrangler.jsonc declares
// run_worker_first=true with single-page-application not_found_handling,
// so any non-API path lands here and gets served from ../web/dist
// (or falls through to index.html for client-side routes).
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
