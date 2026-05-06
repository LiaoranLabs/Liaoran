import { Container } from "@cloudflare/containers";
import { type Sandbox, getSandbox } from "@cloudflare/sandbox";
import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import * as schema from "./db/user/schema";
import { provisionUser } from "./lib/provision";

export { Sandbox } from "@cloudflare/sandbox";

export class AgentContainer extends Container {
  defaultPort = 8080;
  sleepAfter = "5m";
}

type Env = {
  AGENT_CONTAINER: DurableObjectNamespace<AgentContainer>;
  Sandbox: DurableObjectNamespace<Sandbox>;
  liaoran_test: D1Database;
  liaoran_control: D1Database;
  liaoran_artifacts: R2Bucket;
  CF_ACCOUNT_ID: string;
  CF_API_TOKEN: string;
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

app.post("/tasks", async (c) => {
  const db = drizzle(c.env.liaoran_test, { schema });
  const body = await c.req.json<{ title?: unknown }>();
  if (typeof body.title !== "string" || body.title.length === 0) {
    return c.json({ ok: false, error: "title required" }, 400);
  }
  const task = {
    id: crypto.randomUUID(),
    title: body.title,
    status: "pending",
    createdAt: new Date(),
  };
  await db.insert(schema.tasks).values(task);
  return c.json({ ok: true, task });
});

app.get("/tasks", async (c) => {
  const db = drizzle(c.env.liaoran_test, { schema });
  const rows = await db.select().from(schema.tasks);
  return c.json({ ok: true, tasks: rows });
});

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
      { CF_ACCOUNT_ID: c.env.CF_ACCOUNT_ID, CF_API_TOKEN: c.env.CF_API_TOKEN },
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

export default app;
