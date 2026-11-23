import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { Hono } from "hono";
import ts from "typescript";

const require = createRequire(import.meta.url);

function load(path, dependencies = {}, fallback = require) {
  const output = ts.transpileModule(
    readFileSync(new URL(path, import.meta.url), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;
  const module = { exports: {} };
  new Function("exports", "module", "require", output)(
    module.exports,
    module,
    (name) => (name in dependencies ? dependencies[name] : fallback(name)),
  );
  return module.exports;
}

function fixture() {
  let authenticated = 0;
  const pending = [];
  let finishCleanup;
  const origins = load("../../src/lib/origin.ts");
  const cors = load("../../src/lib/cors.ts", { "./origin": origins });
  const { organizationsRouter } = load("../../src/routes/organizations.ts", {
    "@liaoran/shared/locales": {
      getPreferredLocale: () => "en",
      LOCALE_HEADER: "X-Liaoran-Locale",
    },
    "../lib/broadcast": { broadcastToUser: async () => undefined },
    "../lib/cors": cors,
    "../lib/log": { log: { error() {} } },
    "../lib/with-auth": {
      withAuthedUser: async (context, run) => {
        authenticated++;
        return run({ id: "owner", name: "Owner", email: "owner@example.test" });
      },
    },
    "../services/organization": {
      createOrganization: async (_, __, name) => ({
        id: "org_test",
        kind: "organization",
        name,
        role: "owner",
      }),
      requestOrganizationDeletion: async () => "accepted",
      processOrganizationDeletion: () => new Promise((resolve) => { finishCleanup = resolve; }),
    },
  });
  return {
    router: organizationsRouter,
    authenticated: () => authenticated,
    pending,
    finishCleanup: () => finishCleanup(),
    request: (path, init) =>
      organizationsRouter.fetch(
        new Request(`https://liaoran.test${path}`, init),
        { BETTER_AUTH_URL: "https://liaoran.test" },
        { waitUntil: (promise) => pending.push(promise) },
      ),
  };
}

test("organization deletion returns an accepted response while cleanup is pending", async () => {
  const app = fixture();
  const response = await app.request("/organizations/org_test", { method: "DELETE" });
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(app.pending.length, 1);
  app.finishCleanup();
  await Promise.all(app.pending);
});

test("organization mutations reject an untrusted origin before authentication", async () => {
  const app = fixture();
  for (const [path, method] of [
    ["/organizations", "POST"],
    ["/organizations/org_test", "PATCH"],
    ["/organizations/org_test", "DELETE"],
    ["/organizations/org_test/invitations", "POST"],
    ["/organizations/org_test/invitations/invite", "DELETE"],
    ["/organizations/org_test/members/member", "PATCH"],
    ["/organizations/org_test/members/member", "DELETE"],
    ["/organizations/org_test/leave", "POST"],
    ["/organization-invitations/invite/accept", "POST"],
  ]) {
    for (const contentType of ["application/json", "text/plain"]) {
      const response = await app.request(path, {
        method,
        headers: {
          origin: "https://untrusted.liaoran.test",
          "content-type": contentType,
        },
        body: JSON.stringify({ name: "Unwanted team" }),
      });
      assert.equal(response.status, 403, `${method} ${path} ${contentType}`);
    }
  }
  assert.equal(app.authenticated(), 0);
});

test("organization creation accepts trusted browser and native requests", async () => {
  const app = fixture();
  for (const origin of [
    "https://liaoran.test",
    "https://m.liaoran.com",
    undefined,
  ]) {
    const response = await app.request("/organizations", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(origin ? { origin } : {}),
      },
      body: JSON.stringify({ name: "Team" }),
    });
    assert.equal(response.status, 201);
    assert.equal((await response.json()).organization.name, "Team");
  }
  assert.equal(app.authenticated(), 3);
});

test("organization and invitation mutations reject oversized request bodies before authentication", async () => {
  const app = fixture();
  for (const [path, method] of [
    ["/organizations", "POST"],
    ["/organizations/org_test", "PATCH"],
    ["/organizations/org_test", "DELETE"],
    ["/organizations/org_test/invitations", "POST"],
    ["/organizations/org_test/invitations/invite", "DELETE"],
    ["/organizations/org_test/members/member", "PATCH"],
    ["/organizations/org_test/members/member", "DELETE"],
    ["/organizations/org_test/leave", "POST"],
    ["/organization-invitations/invite/accept", "POST"],
  ]) {
    const response = await app.request(path, {
      method,
      headers: {
        origin: "https://liaoran.test",
        "content-type": "application/json",
      },
      body: JSON.stringify({ name: "x".repeat(8 * 1024) }),
    });
    assert.equal(response.status, 413, `${method} ${path}`);
  }
  assert.equal(app.authenticated(), 0);
});

test("mounted organization middleware leaves attachment, workspace and sync requests unread and unchecked for origin until their handlers", async () => {
  const organizations = fixture();
  const dependencies = {
    "@liaoran/shared": { AiConsentRequiredError: class extends Error {} },
    "./lib/cors": { corsMiddleware: async (_, next) => next() },
    "./lib/sql-log": { instrumentPostgresForSqlLog() {} },
    "./lib/log": { log: { error() {} } },
    "./lib/backoffice/admin": { BackofficeHttpError: class extends Error {} },
    "./lib/tenant-context": { TenantAccessError: class extends Error {} },
    "./db/postgres": { DeletedAccountError: class extends Error {} },
  };
  for (const route of ["agents", "ai", "alerts", "auth", "backoffice", "billing", "me", "mobile", "notifications", "sandbox", "sync", "tasks", "users", "privacy", "legal", "workspace", "workspace-shares", "organizations"])
    dependencies[`./routes/${route}`] = { [`${route.replace(/-([a-z])/g, (_, character) => character.toUpperCase())}Router`]: new Hono() };
  dependencies["./routes/organizations"].organizationsRouter = organizations.router;
  let reads = 0;
  const receive = async (c) => {
    assert.equal(reads, 0, `${c.req.path} body was buffered before its handler`);
    assert.equal(c.req.raw.bodyUsed, false);
    const body = await c.req.arrayBuffer();
    return c.json({ bytes: body.byteLength });
  };
  dependencies["./routes/tasks"].tasksRouter.post("/:taskId/attachments", receive);
  dependencies["./routes/workspace"].workspaceRouter.put("/file/bytes", receive);
  dependencies["./routes/sync"].syncRouter.post("/mutate", receive);
  const { app } = load("../../src/worker.ts", dependencies, (name) => name === "hono" || name === "hono/http-exception" ? require(name) : {});
  const boundary = "liaoran-upload-boundary";
  const multipart = `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="attachment.txt"\r\nContent-Type: text/plain\r\n\r\n${"x".repeat(16 * 1024)}\r\n--${boundary}--\r\n`;
  for (const [path, method, contentType, value] of [
    ["/api/tasks/00000000-0000-4000-8000-000000000001/attachments", "POST", `multipart/form-data; boundary=${boundary}`, multipart],
    ["/api/workspace/file/bytes?path=/workspace/upload.txt", "PUT", "application/octet-stream", "x".repeat(16 * 1024)],
    ["/api/sync/mutate", "POST", "application/json", JSON.stringify({ transactions: [{ payload: "x".repeat(16 * 1024) }] })],
  ]) {
    const bytes = new TextEncoder().encode(value);
    for (const declaredLength of [true, false]) {
      reads = 0;
      let offset = 0;
      const body = new ReadableStream({
        pull(controller) {
          reads++;
          if (offset === bytes.length) controller.close();
          else {
            const next = Math.min(offset + 1024, bytes.length);
            controller.enqueue(bytes.subarray(offset, next));
            offset = next;
          }
        },
      }, { highWaterMark: 0 });
      const response = await app.fetch(new Request(`https://liaoran.test${path}`, {
        method,
        headers: {
          origin: "https://untrusted.liaoran.test",
          "content-type": contentType,
          ...(declaredLength ? { "content-length": String(bytes.length) } : {}),
        },
        body,
        duplex: "half",
      }), { BETTER_AUTH_URL: "https://liaoran.test" });
      assert.equal(response.status, 200, `${method} ${path} content-length=${declaredLength}`);
      assert.deepEqual(await response.json(), { bytes: bytes.length });
      assert.ok(reads > 0);
    }
  }
  assert.equal(organizations.authenticated(), 0);
});
