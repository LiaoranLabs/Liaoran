import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { Hono } from "hono";
import ts from "typescript";
import { migratePostgres } from "../lib/postgres-migrations.mjs";
import { createTestDatabase } from "../lib/postgres-test-database.mjs";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../../..", import.meta.url));
function load(file, dependencies = {}) {
  const output = ts.transpileModule(readFileSync(resolve(root, file), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  new Function("exports", "module", "require", output)(module.exports, module,
    (name) => name in dependencies ? dependencies[name] : require(name));
  return module.exports;
}

test("self profile updates preserve account identity and synchronize human names", async (t) => {
  const fixture = await createTestDatabase();
  try {
    await migratePostgres({ connectionString: fixture.connectionString });
    const binding = { connectionString: fixture.connectionString };
    const postgres = load("cloud/src/db/postgres.ts", {
      "../lib/sql-log": { tracePostgresQuery: (_, __, ___, ____, run) => run() },
    });
    const { PostgresStore } = postgres;
    const globalSql = new PostgresStore(binding).sql;
    const schema = load("cloud/src/db/schema/global.ts");
    const { drizzle } = require("drizzle-orm/pg-proxy");
    const createGlobalDb = () => drizzle(async (sql, params, method) => ({
      rows: method === "execute" ? await globalSql.exec(sql, ...params) : await globalSql.raw(sql, params),
    }), { schema });
    const tenantSchema = load("cloud/src/db/schema/tenant.ts");
    const tenantDb = (id) => {
      const store = new PostgresStore(binding, id);
      const db = drizzle(async (sql, params, method) => ({
        rows: method === "execute" ? await store.sql.exec(sql, ...params) : await store.sql.raw(sql, params),
      }), { schema: tenantSchema });
      db.sqlTransaction = (run) => store.transaction(() => run(store.sql));
      return db;
    };
    const profile = load("../packages/shared/src/profile.ts");
    const service = load("cloud/src/services/user.ts", {
      "@liaoran/shared": profile,
      "../db": { createGlobalDb }, "../db/postgres": postgres, "../db/schema/global": schema,
    });
    const state = load("cloud/src/lib/account-state.ts", { "../db/postgres": postgres });
    const accessTokens = load("cloud/src/lib/access-token.ts", {
      "./base64url": load("cloud/src/lib/base64url.ts"), "./hmac-key": load("cloud/src/lib/hmac-key.ts"),
    });
    const auth = load("cloud/src/lib/auth.ts", { "./account-state": state, "./access-token": accessTokens });
    const context = load("cloud/src/lib/tenant-context.ts", { "../db/postgres": postgres, "./auth": auth, "./account-state": state });
    const agents = load("cloud/src/services/agent.ts", {
      "../db/schema/tenant": tenantSchema, "../lib/personas": { DEFAULT_PERSONAS: {} },
    });
    const provision = load("cloud/src/lib/provision.ts", {
      "../db": { createGlobalDb, getTenantDb: async (id) => tenantDb(id) },
      "../db/postgres": postgres, "../db/schema/global": schema, "../services/agent": agents,
      "./account-state": state, "./billing/entitlements": { createDefaultFreeEntitlement: async () => {} },
      "../services/onboarding": {}, "./log": { log: { warn() {} } },
      "./personas": { DEFAULT_PERSONAS: {} }, "./stable-entity-id": {},
    });
    const organizationsService = load("cloud/src/services/organization.ts", {
      "@liaoran/shared": {}, "@liaoran/shared/locales": {}, "../db/postgres": postgres,
      "../lib/billing/entitlements": {}, "../lib/email": {}, "../lib/html": {},
      "../lib/personas": {}, "../lib/stable-entity-id": {}, "../lib/tenant-context": context,
      "./ai-consent": {}, "./account-deletion": {},
    });
    const wrappers = load("cloud/src/lib/with-auth.ts", {
      "./auth": auth, "../db": {}, "./tenant-context": context,
      "./backoffice/admin": { BackofficeHttpError: class extends Error {} },
    });
    const cors = load("cloud/src/lib/cors.ts", { "./origin": load("cloud/src/lib/origin.ts") });
    const events = [];
    const pending = [];
    const environment = {
      HYPERDRIVE: binding, BETTER_AUTH_SECRET: "profile-regression-secret", BETTER_AUTH_URL: "https://liaoran.test",
      UserData: { idFromName: (id) => id, get: (id) => ({ broadcast: async (event) => events.push({ id, event }) }) },
    };
    const { usersRouter } = load("cloud/src/routes/users.ts", {
      "../db": { createGlobalDb }, "../db/schema/global": schema,
      "../lib/with-auth": wrappers, "../services/user": service,
      "../lib/cors": cors, "../lib/broadcast": load("cloud/src/lib/broadcast.ts"),
      "../services/user-language-preference": {},
    });
    const app = new Hono();
    app.onError((error, c) => c.json({ error: error.message }, error.status ?? 500));
    app.route("/api/users", usersRouter);
    const alice = crypto.randomUUID();
    const bob = crypto.randomUUID();
    const bot = crypto.randomUUID();
    for (const [id, name, email] of [[alice, "Alice", "alice@example.test"], [bob, "Bob", "bob@example.test"]])
      await globalSql.exec(`INSERT INTO "user" (id, email, name, created_at, updated_at) VALUES ($1, $2, $3, now(), now())`, id, email, name);
    const organizations = Object.fromEntries(["viewer", "owner", "deleted", "left", "bot"].map((name) => [name, crypto.randomUUID()]));
    for (const [kind, id] of Object.entries(organizations)) {
      await globalSql.exec(`INSERT INTO "user" (id, kind, email, name, owner_user_id, created_at, updated_at) VALUES ($1, 'organization', NULL, $2, $3, now(), now())`, id, `Organization ${kind}`, kind === "owner" ? alice : bob);
      if (kind !== "left")
        await globalSql.exec(`INSERT INTO organization_members (organization_id, user_id, role, created_at) VALUES ($1, $2, $3, now())`, id, alice, kind === "viewer" ? "viewer" : "editor");
    }
    for (const tenantId of [alice, ...Object.values(organizations)]) {
      const sql = new PostgresStore(binding, tenantId).sql;
      await sql.exec(`INSERT INTO agents (id, name, bot_config) VALUES ($1, $2, $3)`, alice, tenantId === organizations.bot ? "Protected bot" : "Alice", tenantId === organizations.bot ? "{}" : null);
      await sql.exec(`INSERT INTO agents (id, name, bot_config) VALUES ($1, 'Other bot', '{}')`, bot);
      await sql.exec(`INSERT INTO agents (id, name, bot_config) VALUES ($1, 'Bob', NULL)`, bob);
    }
    await globalSql.exec(`UPDATE "user" SET deletion_requested_at = now(), deletion_purge_after = now() WHERE id = $1`, organizations.deleted);
    const token = await accessTokens.signAccessToken(environment, { userId: alice, email: "alice@example.test", name: "Alice", sessionId: "session" });
    const headers = { authorization: `Bearer ${token}`, "content-type": "application/json", "X-Liaoran-Space": organizations.viewer };
    const request = (body, extra = {}) => app.fetch(new Request("https://liaoran.test/api/users/me", {
      method: "PATCH", headers: { ...headers, ...extra }, body: typeof body === "string" ? body : JSON.stringify(body),
    }), environment, { waitUntil: (promise) => pending.push(promise) });
    const agentName = async (tenantId, id = alice) => {
      const [row] = await new PostgresStore(binding, tenantId, { allowDeletedTenant: true }).sql.exec(`SELECT name, bot_config FROM agents WHERE id = $1`, id);
      return row;
    };

    await t.test("a viewer in a selected organization changes only their own display name", async () => {
      const response = await request({ name: "  张三 Alice  " });
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.equal(result.id, alice);
      assert.equal(result.name, "张三 Alice");
      assert.equal(result.email, "alice@example.test");
      await Promise.all(pending.splice(0));
      for (const tenantId of [alice, organizations.viewer, organizations.owner])
        assert.equal((await agentName(tenantId)).name, "张三 Alice");
      assert.deepEqual(await agentName(organizations.bot), { name: "Protected bot", bot_config: "{}" });
      for (const tenantId of [organizations.deleted, organizations.left])
        assert.equal((await agentName(tenantId)).name, "Alice");
      assert.equal((await agentName(organizations.viewer, bot)).name, "Other bot");
      assert.equal((await agentName(organizations.viewer, bob)).name, "Bob");
      const rows = await globalSql.exec(`SELECT id, name FROM "user" WHERE id = ANY($1::text[])`, [bob, ...Object.values(organizations)]);
      assert.equal(rows.find((row) => row.id === bob).name, "Bob");
      for (const [kind, id] of Object.entries(organizations))
        assert.equal(rows.find((row) => row.id === id).name, `Organization ${kind}`);
      assert.deepEqual(new Set(events.map(({ id }) => id)), new Set([alice, organizations.viewer, organizations.owner, organizations.bot]));
      assert.ok(events.every(({ event }) => event.type === "user.updated" && event.userId === alice));
    });

    await t.test("existing access tokens resolve the new canonical name and profile reads stay personal", async () => {
      const actor = await auth.getAuthedUser(environment, new Headers(headers));
      assert.equal(actor.id, alice);
      assert.equal(actor.name, "张三 Alice");
      const response = await app.fetch(new Request("https://liaoran.test/api/users/me", { headers }), environment);
      assert.equal((await response.json()).name, "张三 Alice");
    });

    await t.test("stale login and organization seed inputs cannot overwrite canonical human names or bots", async () => {
      const stale = { userId: alice, email: "alice@example.test", name: "Alice" };
      await provision.provisionUser(environment, stale);
      await provision.ensureLoginProvisioned(environment, stale);
      await agents.upsertHumanAgent(tenantDb(alice), { id: alice, name: "Outdated caller" });
      assert.equal((await agentName(alice)).name, "张三 Alice");
      assert.equal((await state.getAvailableAccount(binding, alice)).name, "张三 Alice");
      const actor = { id: alice, email: "alice@example.test", name: "Alice" };
      await organizationsService.seedOrganizationMemberAgent(environment, organizations.viewer, actor);
      await organizationsService.seedOrganizationMemberAgent(environment, organizations.bot, actor);
      assert.equal((await agentName(organizations.viewer)).name, "张三 Alice");
      assert.deepEqual(await agentName(organizations.bot), { name: "Protected bot", bot_config: "{}" });
      await agents.upsertHumanAgent(tenantDb(organizations.bot), { id: alice });
      assert.deepEqual(await agentName(organizations.bot), { name: "Protected bot", bot_config: "{}" });
      assert.equal((await agentName(alice, bot)).name, "Other bot");
    });

    await t.test("concurrent renames converge every active human copy to the canonical profile", async () => {
      await Promise.all([
        service.updateCurrentUserProfile(binding, alice, { name: "Concurrent A" }),
        service.updateCurrentUserProfile(binding, alice, { name: "Concurrent B" }),
      ]);
      const canonical = await state.getAvailableAccount(binding, alice);
      assert.ok(["Concurrent A", "Concurrent B"].includes(canonical.name));
      for (const tenantId of [alice, organizations.viewer, organizations.owner])
        assert.equal((await agentName(tenantId)).name, canonical.name);
      assert.deepEqual(await agentName(organizations.bot), { name: "Protected bot", bot_config: "{}" });
      await service.updateCurrentUserProfile(binding, alice, { name: "张三 Alice" });
    });

    await t.test("invalid fields and names are rejected without changing any profile", async () => {
      for (const input of [null, [], {}, { name: "" }, { name: "  " }, { name: "a".repeat(101) },
        { name: "A\u0000B" }, { name: "\tAlice" }, { name: "Alice\n" }, { name: "A\u007fB" },
        { name: "Hijack", id: bob }, { name: "Hijack", email: "new@example.test" }, { name: 12 }])
        assert.equal((await request(input)).status, 400, JSON.stringify(input));
      assert.equal((await request("not json")).status, 400);
      assert.equal((await state.getAvailableAccount(binding, alice)).name, "张三 Alice");
      assert.equal((await state.getAvailableAccount(binding, bob)).name, "Bob");
    });

    await t.test("profile mutation rejects foreign origins and oversized requests", async () => {
      assert.equal((await request({ name: "Blocked" }, { origin: "https://foreign.test" })).status, 403);
      assert.equal((await request({ name: "x".repeat(4096) })).status, 413);
      assert.equal((await state.getAvailableAccount(binding, alice)).name, "张三 Alice");
    });

    await t.test("organizations and deleted people cannot mutate profiles or revive human agents", async () => {
      const organizationToken = await accessTokens.signAccessToken(environment, { userId: organizations.viewer, sessionId: "forbidden" });
      assert.equal((await request({ name: "Organization hijack" }, { authorization: `Bearer ${organizationToken}` })).status, 401);
      await assert.rejects(() => service.updateCurrentUserProfile(binding, organizations.viewer, { name: "Blocked" }), (error) => error.status === 401);
      await globalSql.exec(`UPDATE "user" SET deletion_requested_at = now(), deletion_purge_after = now() WHERE id = $1`, alice);
      assert.equal((await request({ name: "Deleted rename" })).status, 401);
      await assert.rejects(() => service.updateCurrentUserProfile(binding, alice, { name: "Blocked" }), (error) => error.status === 401);
      assert.equal((await agentName(organizations.viewer)).name, "张三 Alice");
    });
  } finally {
    await fixture.drop();
  }
});
