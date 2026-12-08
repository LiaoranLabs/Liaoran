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
import { createTestSourceLoader } from "../lib/test-source-loader.mjs";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../../..", import.meta.url));
const loadSource = createTestSourceLoader(root);

function load(file, dependencies = {}, fallback = require) {
  const output = ts.transpileModule(readFileSync(resolve(root, file), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  new Function("exports", "module", "require", output)(
    module.exports,
    module,
    (name) => name in dependencies ? dependencies[name] : fallback(name),
  );
  return module.exports;
}

test("organization spaces enforce membership, ownership and independent billing", async (t) => {
  const fixture = await createTestDatabase();
  try {
    await migratePostgres({ connectionString: fixture.connectionString });
    const binding = { connectionString: fixture.connectionString };
    const { PostgresStore, createGlobalDb } = load("cloud/src/db/postgres.ts", {
      "../lib/sql-log": { tracePostgresQuery: (_, __, ___, ____, run) => run() },
    });
    const sql = new PostgresStore(binding).sql;
    const privacy = load("../packages/shared/src/privacy.ts");
    const state = load("cloud/src/lib/account-state.ts", {
      "../db/postgres": { PostgresStore },
    });
    const consent = load("cloud/src/services/ai-consent.ts", {
      "@liaoran/shared": privacy,
      "../db/postgres": { PostgresStore },
      "../lib/account-state": state,
      "../lib/billing/config": { envString: () => null },
    });
    const users = new Map();
    const auth = {
      getAuthedUser: async (_, headers) => {
        const user = users.get(headers.get("x-test-user"));
        if (!user) throw new Error("authentication required");
        await state.assertAccountAvailable(binding, user.id);
        return user;
      },
      resolveAuth: async (_, headers) => ({ user: await auth.getAuthedUser(null, headers) }),
      UnauthenticatedError: class extends Error {},
    };
    const context = load("cloud/src/lib/tenant-context.ts", {
      "../db/postgres": { PostgresStore },
      "./auth": auth,
      "./account-state": state,
    });
    const sharedOrganizations = load("../packages/shared/src/organizations.ts", {
      "./http/errors.ts": load("../packages/shared/src/http/errors.ts"),
    });
    const billing = {
      ...load("../packages/shared/src/billing/usage.ts", {
        "../files/workspace-upload.ts": { WORKSPACE_MAX_BYTES: Number.MAX_SAFE_INTEGER },
      }),
      ...load("../packages/shared/src/billing/plan-catalog.ts"),
    };
    const billingConfig = load("cloud/src/lib/billing/config.ts", {
      "@liaoran/shared": billing,
      "@liaoran/shared/files/workspace-upload": { WORKSPACE_MAX_BYTES: Number.MAX_SAFE_INTEGER },
    });
    const entitlements = loadSource("cloud/src/lib/billing/entitlements.ts", {
      "@liaoran/shared": billing,
      "./config": billingConfig,
      "../../db": { createGlobalDb },
    });
    const disconnected = [];
    const emails = [];
    const purged = [];
    let failPurge = false;
    let purgeGate;
    let purgeEntered;
    const environment = {
      HYPERDRIVE: binding,
      BETTER_AUTH_URL: "https://liaoran.test",
      UserData: {
        idFromName: (id) => ({ toString: () => `do:${id}` }),
        get: (id) => ({ disconnectMember: async (member) => disconnected.push([id.toString(), member]) }),
      },
    };
    const organization = load("cloud/src/services/organization.ts", {
      "@liaoran/shared": { ...privacy, ...sharedOrganizations },
      "@liaoran/shared/locales": load("../packages/shared/src/locales/index.ts", {
        "./en.ts": load("../packages/shared/src/locales/en.ts"),
        "./zh-CN.ts": load("../packages/shared/src/locales/zh-CN.ts"),
        "./schema.ts": load("../packages/shared/src/locales/schema.ts"),
      }),
      "../db/postgres": { PostgresStore },
      "../lib/billing/entitlements": entitlements,
      "../lib/email": { sendEmail: async (_, email) => { emails.push(email); return true; } },
      "../lib/html": load("cloud/src/lib/html.ts"),
      "../lib/personas": { DEFAULT_PERSONAS: { liaoran: { persona: "Liaoran", systemPrompt: "Test", tools: [] } } },
      "../lib/stable-entity-id": { deriveStableEntityId: async () => crypto.randomUUID() },
      "../lib/tenant-context": context,
      "./ai-consent": consent,
      "./account-deletion": { purgeOrganizationResources: async (_, id) => {
        purged.push(id);
        if (purgeGate) {
          purgeEntered();
          await purgeGate;
        }
        if (failPurge) {
          failPurge = false;
          await sql.exec(`DELETE FROM organization_members WHERE organization_id = $1`, id);
          throw new Error("temporary cleanup failure");
        }
      } },
    });
    async function user(name, verified = true) {
      const actor = { id: crypto.randomUUID(), email: `${name.toLowerCase()}@example.test`, name };
      await sql.exec(
        `INSERT INTO "user" (id, email, name, email_verified, created_at, updated_at) VALUES ($1, $2, $3, $4, now(), now())`,
        actor.id, actor.email, actor.name, verified,
      );
      users.set(actor.id, actor);
      await consent.acceptRegistrationAgreement(binding, actor.id, privacy.PRIVACY_POLICY_VERSION);
      return actor;
    }
    const owner = await user("Owner");
    const editor = await user("Editor");
    const viewer = await user("Viewer", false);
    const outsider = await user("Outsider");
    let shared;
    async function pushTokensForShared() {
      const push = load("cloud/src/services/push-token.ts", { "../db/postgres": { PostgresStore } });
      return push.listActiveDevicePushTokens(binding, shared.id);
    }

    await t.test("creates a sessionless organization user with independent billing and default agents", async () => {
      await plan(owner.id, "pro");
      shared = await organization.createOrganization(environment, owner, "Team");
      assert.equal(shared.role, "owner");
      assert.match(shared.id, /^org_/);
      const [account] = await sql.exec(`SELECT kind, email, owner_user_id, email_verified FROM "user" WHERE id = $1`, shared.id);
      assert.deepEqual(account, { kind: "organization", email: null, owner_user_id: owner.id, email_verified: false });
      assert.equal((await sql.exec(`SELECT id FROM session WHERE user_id = $1`, shared.id)).length, 0);
      assert.equal((await sql.exec(`SELECT id FROM account WHERE user_id = $1`, shared.id)).length, 0);
      assert.equal((await sql.exec(`SELECT role FROM organization_members WHERE organization_id = $1 AND user_id = $2`, shared.id, owner.id))[0].role, "editor");
      assert.equal((await context.getTenantContextById(binding, owner.id, shared.id)).role, "owner");
      await assert.rejects(() => state.assertAccountAvailable(binding, shared.id), /unavailable/);
      await assert.rejects(() => context.getTenantContextById(binding, shared.id, shared.id), /unavailable/);
      assert.deepEqual(await sql.exec(`SELECT to_regclass('organizations') AS organizations, to_regclass('billing_accounts') AS billing_accounts`).then((rows) => rows[0]), { organizations: null, billing_accounts: null });
      await assert.rejects(() => sql.exec(`UPDATE "user" SET email = NULL WHERE id = $1`, owner.id), /user_identity_check/);
      await assert.rejects(() => sql.exec(`UPDATE "user" SET email = 'organization@example.test' WHERE id = $1`, shared.id), /user_identity_check/);
      await assert.rejects(() => sql.exec(`UPDATE organization_members SET role = 'owner' WHERE organization_id = $1`, shared.id), /organization_members_role_check/);
      assert.equal(await entitlements.resolveUserPlan(new PostgresStore(binding), owner.id), "pro");
      assert.equal(await entitlements.resolveUserPlan(new PostgresStore(binding), shared.id), "free");
      assert.equal((await sql.exec(`SELECT user_id FROM user_entitlements WHERE user_id = $1`, shared.id)).length, 1);
      assert.equal(await consent.hasAcceptedAgreement(binding, shared.id), true);
      const teamSql = new PostgresStore(binding, shared.id).sql;
      assert.equal((await teamSql.exec(`SELECT id FROM agents`)).length, 2);
      await teamSql.exec(`INSERT INTO projects (id, name) VALUES ($1, 'Shared project')`, crypto.randomUUID());
      assert.equal((await new PostgresStore(binding, owner.id).sql.exec(`SELECT id FROM projects`)).length, 0);
      const other = await organization.createOrganization(environment, outsider, "Other team");
      assert.equal((await new PostgresStore(binding, other.id).sql.exec(`SELECT id FROM projects`)).length, 0);
    });

    await t.test("pending invitations expose acceptance without granting Team HTTP, sync, WebSocket or Sandbox access", async () => {
      const invitee = await user("PendingInvitee");
      const effects = [];
      const pending = [];
      const wrappers = load("cloud/src/lib/with-auth.ts", {
        "./auth": auth,
        "./backoffice/admin": { BackofficeHttpError: class extends Error {} },
        "../db": { getTenantDb: async (id) => {
          effects.push(["tenant", id]);
          return { userId: id, sql: new PostgresStore(binding, id).sql };
        } },
        "./tenant-context": context,
      });
      const origins = load("cloud/src/lib/origin.ts");
      const { organizationsRouter } = load("cloud/src/routes/organizations.ts", {
        "@liaoran/shared/locales": { getPreferredLocale: () => "en", LOCALE_HEADER: "X-Liaoran-Locale" },
        "../lib/broadcast": { broadcastToUser: async () => undefined },
        "../lib/log": { log: { error() {} } },
        "../lib/cors": load("cloud/src/lib/cors.ts", { "./origin": origins }),
        "../lib/with-auth": wrappers,
        "../services/organization": organization,
      });
      const { syncRouter } = load("cloud/src/routes/sync.ts", {
        "@liaoran/shared": { SYNC_PROTOCOL_VERSION: "invitation-test" },
        "../db/postgres": { PostgresStore },
        "../lib/auth": auth,
        "../lib/broadcast": { broadcastToUser: async () => undefined },
        "../lib/log": { log: {} },
        "../lib/tenant-context": context,
        "../sync/metadata": { ensureSyncMetadata: async () => effects.push(["sync-metadata"]) },
        "../sync/user-data": {
          EntityMutationRejectedError: class extends Error {},
          executeEntityMutation: async () => { throw new Error("Pending invitations must not execute mutations"); },
          syncBootstrap: () => { throw new Error("Pending invitations must not read synchronization data"); },
        },
      });
      const { meRouter } = load("cloud/src/routes/me.ts", {
        "../lib/auth": auth,
        "../lib/tenant-context": context,
        "../user-data": { SYNC_USER_ID_HEADER: "x-liaoran-user-id" },
      });
      const { sandboxRouter } = load("cloud/src/routes/sandbox.ts", {
        "../agent/sandbox/gc": { sweepUserSandboxes: async () => effects.push(["sandbox-sweep"]) },
        "../agent/sandbox/provision": {
          sandboxKeyForUser: async (id) => { effects.push(["sandbox-key", id]); return id; },
        },
        "../agent/sandbox/registry": { getSandboxRow: async () => null },
        "../agent/sandbox/snapshot": {},
        "../agent/sandbox/tool-deps": {
          ensureWorkbenchReady: async () => {
            effects.push(["sandbox-start"]);
            return { fetch: async () => new Response("terminal") };
          },
        },
        "../lib/billing/errors": { asBillingLimitError: () => null },
        "../lib/billing/plan-features": { assertCanUseBillingFeature: async () => effects.push(["sandbox-billing"]) },
        "../lib/log": { log: {} },
        "../lib/tenant-context": context,
        "../lib/with-auth": wrappers,
      });
      const { workspaceRouter } = load("cloud/src/routes/workspace.ts", {
        hono: { Hono },
        agents: { getAgentByName: async (_, id) => {
          effects.push(["workspace", id]);
          return { writeFileStream: async (path) => effects.push(["file-write", id, path]) };
        } },
        "@liaoran/shared/files/workspace-upload": { WORKSPACE_UPLOAD_CONFLICTS: ["overwrite"], getWorkspacePathShapeViolation: () => null },
        "../lib/with-auth": wrappers,
      }, () => ({}));
      const runtime = {
        ...environment,
        UserData: {
          ...environment.UserData,
          get: (id) => ({ fetch: async (request) => {
            effects.push(["websocket", id.toString(), request.headers.get(context.ACTOR_USER_ID_HEADER)]);
            return Response.json({ connected: true });
          } }),
        },
      };
      const app = new Hono();
      app.onError((error) => {
        if (error instanceof context.TenantAccessError) return error.getResponse();
        throw error;
      });
      app.route("/api", organizationsRouter);
      app.route("/api/sync", syncRouter);
      app.route("/api/sandbox", sandboxRouter);
      app.route("/api/workspace", workspaceRouter);
      app.route("/", meRouter);
      app.get("/api/data", (c) => wrappers.withAuthedTenantDb(c, async (_, db) => c.json(await db.sql.exec(`SELECT id FROM projects`))));
      app.post("/api/data", (c) => wrappers.withAuthedTenantDb(c, async (_, db) => {
        await db.sql.exec(`INSERT INTO projects (id, name) VALUES ('invitation-scope-write', 'Accepted member project')`);
        return c.json({ ok: true });
      }));
      const request = (actor, path, { method = "GET", spaceId, body, headers = {} } = {}) => app.fetch(
        new Request(`https://liaoran.test${path}`, {
          method,
          headers: {
            "x-test-user": actor.id,
            "content-type": "application/json",
            ...(spaceId ? { "X-Liaoran-Space": spaceId } : {}),
            ...headers,
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
        runtime,
        { waitUntil: (promise) => pending.push(promise) },
      );
      const workerDependencies = {
        "@liaoran/shared": { AiConsentRequiredError: class extends Error {} },
        agents: { routeAgentRequest: async (request) => {
          effects.push(["agent-forward", new URL(request.url).pathname]);
          return Response.json({ routed: true });
        } },
        "./lib/agent-runtime-path": load("cloud/src/lib/agent-runtime-path.ts"),
        "./lib/auth": auth,
        "./lib/cors": { corsMiddleware: async (_, next) => next() },
        "./lib/sql-log": { instrumentPostgresForSqlLog() {} },
        "./lib/log": { log: { error() {} } },
        "./lib/backoffice/admin": { BackofficeHttpError: class extends Error {} },
        "./lib/tenant-context": context,
        "./db/postgres": { DeletedAccountError: class extends Error {} },
      };
      for (const route of ["agents", "ai", "auth", "backoffice", "billing", "me", "mobile", "notifications", "sandbox", "sync", "tasks", "users", "privacy", "legal", "workspace", "workspace-shares", "organizations"])
        workerDependencies[`./routes/${route}`] = { [`${route.replace(/-([a-z])/g, (_, character) => character.toUpperCase())}Router`]: new Hono() };
      const { app: worker } = load("cloud/src/worker.ts", workerDependencies, (name) => name === "hono" || name === "hono/http-exception" ? require(name) : {});
      const agentRequest = (actor, path, { method = "GET", upgrade } = {}) => worker.fetch(new Request(`https://liaoran.test${path}`, {
        method,
        headers: {
          ...(actor ? { "x-test-user": actor.id } : {}),
          ...(upgrade === undefined ? {} : { Upgrade: upgrade }),
        },
      }), runtime);
      const invitationResponse = await request(owner, `/api/organizations/${shared.id}/invitations`, {
        method: "POST", body: { email: invitee.email, role: "editor" },
      });
      assert.equal(invitationResponse.status, 201);
      const { invitation } = await invitationResponse.json();
      assert.match(emails.at(-1).html, /href="https:\/\/liaoran\.test\/settings\/spaces#invitations"/);
      const discovery = await request(invitee, "/api/spaces");
      assert.equal(discovery.status, 200);
      const discovered = await discovery.json();
      assert.deepEqual(discovered.spaces.map((space) => space.id), [invitee.id]);
      assert.equal(discovered.invitations.find((item) => item.id === invitation.id).organizationId, shared.id);
      assert.equal((await sql.exec(`SELECT user_id FROM organization_members WHERE organization_id = $1 AND user_id = $2`, shared.id, invitee.id)).length, 0);
      assert.equal((await new PostgresStore(binding, shared.id).sql.exec(`SELECT id FROM agents WHERE id = $1`, invitee.id)).length, 0);
      assert.equal((await sql.exec(`SELECT accepted_at FROM organization_invitations WHERE id = $1`, invitation.id))[0].accepted_at, null);
      const operations = [
        [`/api/organizations/${shared.id}`, {}],
        [`/api/organizations/${shared.id}`, { method: "PATCH", body: { name: "Unauthorized rename" } }],
        ["/api/data", {}],
        ["/api/data", { method: "POST" }],
        ["/api/data", { headers: { [context.ACTOR_USER_ID_HEADER]: owner.id } }],
        [`/api/sync/bootstrap?schemaHash=invitation-test&spaceId=${shared.id}`, { spaceId: null }],
        ["/api/sync/deltas?schemaHash=invitation-test", {}],
        ["/api/sync/mutate?schemaHash=invitation-test", { method: "POST", body: {} }],
        [`/ws?spaceId=${shared.id}`, { spaceId: null, headers: { upgrade: "websocket" } }],
        ["/ws", { headers: { upgrade: "websocket", [context.ACTOR_USER_ID_HEADER]: owner.id } }],
        ["/api/sandbox", {}],
        [`/api/sandbox/terminal?spaceId=${shared.id}`, { spaceId: null, headers: { upgrade: "websocket" } }],
        ["/api/sandbox/restart", { method: "POST" }],
        ["/api/sandbox/stop", { method: "POST" }],
        ["/api/workspace/files?dir=/workspace", {}],
        ["/api/workspace/file/bytes?path=/workspace/pending.txt", { method: "PUT", body: "Pending must not write", headers: { "content-length": "24" } }],
        ["/api/workspace/mkdir", { method: "POST", body: { path: "/workspace/pending" } }],
        ["/api/workspace/mv", { method: "POST", body: { src: "/workspace/a", dest: "/workspace/b" } }],
        ["/api/workspace/file?path=/workspace/pending.txt", { method: "DELETE" }],
      ];
      for (const [path, options] of operations) {
        const response = await request(invitee, path, { spaceId: shared.id, ...options });
        assert.equal(response.status, 403, `${options.method ?? "GET"} ${path}`);
        assert.equal((await response.json()).code, "space_access_denied");
      }
      const workspacePath = `/agents/user-workspace/${shared.id}`;
      for (const actor of [invitee, outsider]) {
        for (const [suffix, options] of [
          ["", {}],
          ["", { method: "POST" }],
          ["/callback", { method: "POST" }],
          ["/callback", { method: "DELETE" }],
          ["/callback", { upgrade: "websocket" }],
          ["/callback", { upgrade: "WebSocket" }],
          ["/callback", { upgrade: "WEBSOCKET, h2c" }],
          ["/callback/anything", {}],
          ["/callback/anything", { method: "POST" }],
        ]) {
          const response = await agentRequest(actor, `${workspacePath}${suffix}`, options);
          assert.equal(response.status, 403, `${actor.name}: ${options.method ?? "GET"} ${suffix} ${options.upgrade ?? ""}`);
          assert.equal((await response.json()).code, "space_access_denied");
        }
        assert.equal((await agentRequest(actor, `/agents/user-workspace//${shared.id}`, { upgrade: "websocket" })).status, 404);
      }
      assert.deepEqual(effects, []);
      assert.equal((await new PostgresStore(binding, shared.id).sql.exec(`SELECT id FROM projects WHERE id = 'invitation-scope-write'`)).length, 0);
      const accepted = await request(invitee, `/api/organization-invitations/${invitation.id}/accept`, { method: "POST" });
      assert.equal(accepted.status, 200);
      assert.equal((await accepted.json()).organization.id, shared.id);
      await Promise.all(pending);
      const acceptedDiscovery = await (await request(invitee, "/api/spaces")).json();
      assert.equal(acceptedDiscovery.spaces.some((space) => space.id === shared.id), true);
      assert.equal(acceptedDiscovery.invitations.some((item) => item.id === invitation.id), false);
      assert.equal((await sql.exec(`SELECT role FROM organization_members WHERE organization_id = $1 AND user_id = $2`, shared.id, invitee.id))[0].role, "editor");
      assert.ok((await sql.exec(`SELECT accepted_at FROM organization_invitations WHERE id = $1`, invitation.id))[0].accepted_at);
      assert.equal((await request(invitee, "/api/data", { method: "POST", spaceId: shared.id })).status, 200);
      assert.equal((await new PostgresStore(binding, shared.id).sql.exec(`SELECT id FROM projects WHERE id = 'invitation-scope-write'`)).length, 1);
      assert.equal((await request(invitee, `/ws?spaceId=${shared.id}`, { headers: { upgrade: "websocket" } })).status, 200);
      assert.ok(effects.some(([effect, tenant, actor]) => effect === "websocket" && tenant === `do:${shared.id}` && actor === invitee.id));
      assert.equal((await request(invitee, `/api/sandbox/terminal?spaceId=${shared.id}`, { headers: { upgrade: "websocket" } })).status, 200);
      assert.ok(effects.some(([effect]) => effect === "sandbox-start"));
      assert.equal((await request(invitee, "/api/workspace/file/bytes?path=/workspace/accepted.txt", { method: "PUT", spaceId: shared.id, body: "Accepted member writes", headers: { "content-length": "24" } })).status, 200);
      assert.ok(effects.some(([effect, tenant, path]) => effect === "file-write" && tenant === shared.id && path === "/workspace/accepted.txt"));
      assert.equal((await agentRequest(invitee, workspacePath, { upgrade: "websocket" })).status, 200);
      assert.equal((await agentRequest(invitee, `${workspacePath}/callback`, { method: "POST" })).status, 200);
      assert.equal((await agentRequest(invitee, `${workspacePath}/callback/anything`)).status, 200);
      assert.equal((await agentRequest(undefined, `${workspacePath}/callback?state=oauth-proof&code=code`)).status, 200);
      await new PostgresStore(binding, shared.id).sql.exec(`DELETE FROM projects WHERE id = 'invitation-scope-write'`);
    });

    await t.test("binds invitations to canonical verified emails and rejects expired or revoked invitations", async () => {
      const invitation = await organization.inviteOrganizationMember(environment, owner, shared.id, { email: editor.email.toUpperCase(), role: "editor", locale: "en" });
      assert.equal(invitation.emailSent, true);
      assert.equal(emails.at(-1).to, editor.email);
      assert.equal((await organization.listSpaces(binding, editor)).invitations.length, 1);
      assert.equal((await organization.listSpaces(binding, outsider)).invitations.length, 0);
      await assert.rejects(() => organization.acceptOrganizationInvitation(environment, outsider, invitation.invitation.id), /another verified email/);
      await organization.acceptOrganizationInvitation(environment, editor, invitation.invitation.id);
      assert.equal((await context.getTenantContextById(binding, editor.id, shared.id)).role, "editor");
      await assert.rejects(() => organization.inviteOrganizationMember(environment, owner, shared.id, { email: editor.email, role: "viewer", locale: "en" }), /already a member/);
      const first = await organization.inviteOrganizationMember(environment, owner, shared.id, { email: viewer.email, role: "viewer", locale: "en" });
      await assert.rejects(() => organization.acceptOrganizationInvitation(environment, viewer, first.invitation.id), /another verified email/);
      await sql.exec(`UPDATE "user" SET email_verified = true WHERE id = $1`, viewer.id);
      await sql.exec(`UPDATE organization_invitations SET expires_at = now() - interval '1 second' WHERE id = $1`, first.invitation.id);
      await assert.rejects(() => organization.acceptOrganizationInvitation(environment, viewer, first.invitation.id), /invitation expired/i);
      const second = await organization.inviteOrganizationMember(environment, owner, shared.id, { email: viewer.email, role: "viewer", locale: "en" });
      await organization.revokeOrganizationInvitation(binding, owner.id, shared.id, second.invitation.id);
      await assert.rejects(() => organization.acceptOrganizationInvitation(environment, viewer, second.invitation.id), /invitation expired/i);
      const third = await organization.inviteOrganizationMember(environment, owner, shared.id, { email: viewer.email, role: "viewer", locale: "en" });
      await organization.acceptOrganizationInvitation(environment, viewer, third.invitation.id);
      assert.equal((await context.getTenantContextById(binding, viewer.id, shared.id)).role, "viewer");
    });

    await t.test("keeps authenticated actor separate from selected tenant and denies viewer writes", async () => {
      const wrappers = load("cloud/src/lib/with-auth.ts", {
        "./auth": auth,
        "./backoffice/admin": { BackofficeHttpError: class extends Error {} },
        "../db": { getTenantDb: async (id) => ({ userId: id }) },
        "./tenant-context": context,
      });
      const app = new Hono();
      for (const method of ["get", "post"]) app[method]("/data", (c) => wrappers.withAuthedTenantDb(c, async (actor, db, access) => c.json({ actor: actor.id, tenant: db.userId, role: access.role })));
      const request = (actor, method = "GET", spaceId = shared.id) => app.fetch(new Request("https://liaoran.test/data", { method, headers: { "x-test-user": actor.id, "X-Liaoran-Space": spaceId } }), environment);
      const response = await request(editor, "POST");
      assert.deepEqual(await response.json(), { actor: editor.id, tenant: shared.id, role: "editor" });
      assert.equal((await request(viewer, "GET")).status, 200);
      assert.equal((await request(viewer, "POST")).status, 403);
      assert.equal((await request(outsider)).status, 403);
      assert.equal((await request(editor, "GET", owner.id)).status, 403);
      const personal = await request(editor, "GET", editor.id);
      assert.equal((await personal.json()).tenant, editor.id);
    });

    await t.test("team task changes create independent personal notifications once per committed batch", async () => {
      const creator = await user("TaskUpdateCreator");
      const recipient = await user("TaskUpdateRecipient");
      await join(shared.id, creator, "editor");
      await join(shared.id, recipient, "viewer");
      const { executeEntityMutation } = loadSource("cloud/src/sync/mutate.ts");
      const { pruneSyncHistory } = loadSource("cloud/src/sync/state.ts");
      const tenantSchema = loadSource("cloud/src/db/schema/tenant.ts");
      const { createTenantDb } = loadSource("cloud/src/db/index.ts", {
        "./schema/tenant": tenantSchema,
      });
      const { listNotifications, dismiss } = loadSource("cloud/src/services/notification.ts", {
        "../db/schema/tenant.ts": tenantSchema,
      });
      const personal = (member) => createTenantDb(new PostgresStore(binding, member.id), async () => {});
      const notices = (member) => listNotifications(personal(member));
      const team = new PostgresStore(binding, shared.id);
      const participants = async (id) =>
        (await team.sql.exec(`SELECT user_id FROM task_members WHERE task_id = $1 ORDER BY user_id`, id))
          .map(({ user_id }) => user_id);
      const taskId = crypto.randomUUID();
      const request = (...changes) => ({
        batchId: crypto.randomUUID(),
        transactions: changes.map(([id, payload, modelName = "tasks", action = "UPDATE"]) => ({
          clientId: "team-notification-test",
          clientTxId: crypto.randomUUID(),
          modelName,
          modelId: id,
          action,
          payload,
        })),
      });
      const send = (body, actor = editor) => executeEntityMutation({
        storage: team, request: body, actorUserId: actor.id, teamName: shared.name,
      });
      const createdAt = new Date().toISOString();
      await send(request([taskId, {
        title: "Release", status: "next", kind: "user", assigneeId: owner.id,
        createdAt, updatedAt: createdAt, revBy: editor.id,
      }, "tasks", "INSERT"]), creator);
      assert.deepEqual(await participants(taskId), [creator.id]);
      await assert.rejects(() => send(request([taskId, { participantIds: editor.id }])), /Unknown mutation field/);

      await send(request([taskId, { priority: "high" }]));
      await team.sql.exec(
        `UPDATE sync_entity_changes SET recorded_at = '2000-01-01'
         WHERE entity = 'tasks' AND record_id = $1 AND change_kind = 'insert'`, taskId,
      );
      assert.equal((await team.transaction(() => pruneSyncHistory(team.sql))).pruned, 1);
      assert.deepEqual(await participants(taskId), [creator.id]);

      assert.deepEqual((await send(request([taskId, { status: "in_progress" }]), owner)).notificationRecipients, [creator.id]);
      const [creatorStatus] = await notices(creator);
      assert.deepEqual(creatorStatus.payload.status, ["next", "in_progress"]);
      await dismiss(personal(creator), creatorStatus.id);
      await assert.rejects(() => send(request(
        [taskId, { status: "done" }],
        [crypto.randomUUID(), { status: "waiting" }],
      )), /no longer exists/);
      assert.equal((await notices(owner)).length, 0);
      assert.equal((await notices(creator)).length, 0);

      const dueDate = "2027-01-04T10:00:00.000Z";
      const update = request([taskId, {
        status: "waiting", dueDate, title: "Team release", description: "Check the release build",
      }]);
      assert.deepEqual((await send(update)).notificationRecipients, [owner.id, creator.id]);
      assert.deepEqual((await send(update)).notificationRecipients, []);
      const [changed] = await notices(owner);
      assert.equal((await notices(owner)).length, 1);
      assert.equal(changed.kind, "team_task_updated");
      assert.equal(changed.taskId, taskId);
      assert.equal(changed.actorId, editor.id);
      assert.deepEqual(changed.payload, {
        spaceId: shared.id, spaceName: shared.name, actorName: editor.name,
        taskTitle: "Team release", status: ["in_progress", "waiting"], dueDate: [null, dueDate],
        title: ["Release", "Team release"], description: "Check the release build",
      });
      assert.equal((await notices(editor)).length, 0);
      assert.equal((await notices(outsider)).length, 0);
      const [creatorUpdate] = await notices(creator);
      assert.deepEqual(creatorUpdate.payload, changed.payload);

      await dismiss(personal(owner), changed.id);
      await dismiss(personal(creator), creatorUpdate.id);
      assert.equal((await notices(owner)).length, 0);

      const commentId = crypto.randomUUID();
      const comment = request([commentId, {
        id: commentId, taskId, userId: editor.id, text: "Build is ready for review",
        createdAt: dueDate, updatedAt: dueDate,
      }, "comments", "INSERT"]);
      assert.deepEqual((await send(comment)).notificationRecipients, [owner.id, creator.id]);
      assert.deepEqual((await send(comment)).notificationRecipients, []);
      const [commentNotice] = await notices(owner);
      assert.equal(commentNotice.payload.comment, "Build is ready for review");
      const [creatorComment] = await notices(creator);
      assert.deepEqual(creatorComment.payload, commentNotice.payload);
      await dismiss(personal(owner), commentNotice.id);
      await dismiss(personal(creator), creatorComment.id);
      assert.equal((await notices(owner)).length, 0);

      const reassignment = await send(request([taskId, { assigneeId: recipient.id }]));
      assert.deepEqual(reassignment.notificationRecipients, [owner.id, recipient.id, creator.id]);
      const [reassigned] = await notices(owner);
      assert.equal(reassigned.payload.assignment, "reassigned");
      const [assigned] = await notices(recipient);
      assert.equal(assigned.payload.assignment, "assigned");
      const [creatorReassignment] = await notices(creator);
      assert.equal(creatorReassignment.payload.assignment, undefined);
      await dismiss(personal(owner), reassigned.id);
      await dismiss(personal(creator), creatorReassignment.id);
      assert.equal((await notices(owner)).length, 0);
      assert.equal((await notices(recipient)).length, 1);
      await dismiss(personal(recipient), assigned.id);

      const longDescription = "Update ".repeat(50);
      assert.deepEqual((await send(request([taskId, { description: longDescription }]))).notificationRecipients, [recipient.id, creator.id]);
      const [longUpdate] = await notices(recipient);
      assert.equal(longUpdate.payload.description, `${longDescription.slice(0, 180)}…`);
      assert.deepEqual((await send(request(
        [taskId, { description: `${longDescription}temporary` }],
        [taskId, { description: longDescription }],
      ))).notificationRecipients, []);

      const unassignedId = crypto.randomUUID();
      await send(request([unassignedId, {
        title: "Unassigned", status: "inbox", kind: "user", assigneeId: null,
        createdAt, updatedAt: createdAt,
      }, "tasks", "INSERT"]), creator);
      assert.deepEqual((await send(request([unassignedId, { status: "next" }]), creator)).notificationRecipients, []);
      assert.deepEqual(await participants(unassignedId), [creator.id]);
      assert.deepEqual((await send(request([unassignedId, { status: "done" }]))).notificationRecipients, [creator.id]);

      await team.sql.exec(
        `INSERT INTO task_members (task_id, user_id) VALUES ($1, $2), ($1, $3)`,
        unassignedId, viewer.id, outsider.id,
      );
      const participantComment = request([crypto.randomUUID(), {
        taskId: unassignedId, userId: editor.id, text: "I reviewed this task",
        createdAt, updatedAt: createdAt,
      }, "comments", "INSERT"]);
      assert.deepEqual((await send(participantComment)).notificationRecipients.sort(), [creator.id, viewer.id].sort());

      const participantUpdate = request([unassignedId, { title: "Reviewed" }]);
      assert.deepEqual(
        (await send(participantUpdate, owner)).notificationRecipients.sort(),
        [creator.id, editor.id, viewer.id].sort(),
      );
      assert.deepEqual((await send(participantUpdate, owner)).notificationRecipients, []);
      const [commenterNotice] = await notices(editor);
      assert.deepEqual(commenterNotice.payload.title, ["Unassigned", "Reviewed"]);
      assert.equal((await notices(outsider)).length, 0);
      await team.sql.exec(`DELETE FROM task_members WHERE task_id = $1 AND user_id = $2`, unassignedId, creator.id);
      assert.deepEqual((await send(request([unassignedId, { title: "Reviewed again" }]))).notificationRecipients, [viewer.id]);
      await send(request([unassignedId, {}, "tasks", "DELETE"]));
      assert.deepEqual(await participants(unassignedId), []);

      assert.deepEqual((await send(request([taskId, { assigneeId: creator.id }]))).notificationRecipients, [recipient.id, creator.id]);
      await sql.exec(`DELETE FROM organization_members WHERE organization_id = $1 AND user_id = $2`, shared.id, creator.id);
      assert.deepEqual((await send(request([taskId, { title: "Former member task" }]))).notificationRecipients, []);
      assert.equal((await notices(creator)).length, 0);
      await sql.exec(`DELETE FROM organization_members WHERE organization_id = $1 AND user_id = $2`, shared.id, recipient.id);
      assert.equal((await notices(recipient)).length, 0);
    });

    await t.test("revokes live notification and agent connections when organization membership changes", async () => {
      const data = new Map();
      const pending = [];
      const sent = [];
      const agentClosed = [];
      let closed = false;
      const socket = {
        deserializeAttachment: () => ({ actorUserId: editor.id, tenantId: shared.id }),
        send: (body) => sent.push(body),
        close: () => { closed = true; },
      };
      const { UserData } = load("cloud/src/user-data.ts", {
        "@liaoran/shared": { PENDING_COMMENT_AUTHOR_ID: "self" },
        "@liaoran/shared/util/agent-mentions": {},
        agents: { getAgentByName: async (_, id) => ({ disconnectMember: async (actor) => agentClosed.push([id, actor]) }) },
        "cloudflare:workers": { DurableObject: class { constructor(ctx, env) { this.ctx = ctx; this.env = env; } } },
        "./db": {},
        "./db/postgres": { PostgresStore },
        "./lib/log": { log: {} },
        "./lib/account-state": state,
        "./lib/tenant-context": context,
        "./lib/user-activity": {},
        "./services/agent": {},
        "./services/agent-dispatch": {},
        "./services/comment": {},
        "./services/task": {},
        "./services/task-owner-handoff": load("cloud/src/services/task-owner-handoff.ts", {
          "@liaoran/shared": load("../packages/shared/src/task-review.ts"),
        }),
        "./services/task-workflow": {},
        "./scheduling/user-scheduler": { UserScheduler: class { restoreAlarm() {} } },
        "./services/workspace-file-share": {},
        "./sync/metadata": {},
        "./sync/user-data": {},
      });
      const instance = new UserData({
        id: { equals: (id) => id.toString() === `do:${shared.id}` },
        storage: {
          get: async (key) => data.get(key),
          put: async (key, value) => data.set(key, value),
          list: async ({ prefix }) => new Map([...data].filter(([key]) => key.startsWith(prefix))),
          delete: async (keys) => { for (const key of Array.isArray(keys) ? keys : [keys]) data.delete(key); },
        },
        blockConcurrencyWhile: (run) => run(),
        waitUntil: (promise) => pending.push(promise),
        getWebSockets: (tag) => !closed && (!tag || tag === editor.id) ? [socket] : [],
      }, environment);
      const agentTaskId = crypto.randomUUID();
      await instance.registerAgentConnection(shared.id, agentTaskId, editor.id);
      await instance.broadcast({ type: "test", count: 1 });
      await Promise.all(pending.splice(0));
      assert.equal(sent.length, 1);
      await sql.exec(`DELETE FROM organization_members WHERE organization_id = $1 AND user_id = $2`, shared.id, editor.id);
      await instance.broadcast({ type: "test", count: 2 });
      await Promise.all(pending.splice(0));
      assert.equal(closed, true);
      assert.equal(sent.length, 1);
      await sql.exec(`INSERT INTO organization_members (organization_id, user_id, role, created_at) VALUES ($1, $2, 'editor', now())`, shared.id, editor.id);
      closed = false;
      const get = environment.UserData.get;
      environment.UserData.get = () => instance;
      try {
        await organization.removeOrganizationMember(environment, owner.id, shared.id, editor.id);
      } finally {
        environment.UserData.get = get;
      }
      assert.equal(closed, true);
      assert.deepEqual(agentClosed, [[agentTaskId, editor.id]]);
      assert.equal((await instance.ctx.storage.list({ prefix: "agentConnection:" })).size, 0);
      await sql.exec(`INSERT INTO organization_members (organization_id, user_id, role, created_at) VALUES ($1, $2, 'editor', now())`, shared.id, editor.id);
    });

    await t.test("push recipients contain only active organization members and active device claims", async () => {
      const push = load("cloud/src/services/push-token.ts", { "../db/postgres": { PostgresStore } });
      const tokens = new Map();
      const departing = await user("Departing");
      await sql.exec(`INSERT INTO organization_members (organization_id, user_id, role, created_at) VALUES ($1, $2, 'editor', now())`, shared.id, departing.id);
      for (const actor of [owner, editor, viewer, outsider, departing]) {
        const token = `ExponentPushToken[${crypto.randomUUID()}]`;
        tokens.set(actor.id, token);
        await push.registerDevicePushToken(binding, actor.id, { token, deviceId: crypto.randomUUID(), platform: "ios" });
      }
      const revoked = await push.registerDevicePushToken(binding, editor.id, { token: `ExponentPushToken[${crypto.randomUUID()}]`, deviceId: crypto.randomUUID(), platform: "android" });
      await sql.exec(`UPDATE push_installations SET revoked_at = now() WHERE id = $1`, revoked.id);
      await sql.exec(`UPDATE "user" SET deletion_requested_at = now() WHERE id = $1`, departing.id);
      const active = await push.listActiveDevicePushTokens(binding, shared.id);
      assert.deepEqual(new Set(active.map((row) => row.ownerUserId)), new Set([owner.id, editor.id, viewer.id]));
      assert.deepEqual(new Set(active.map((row) => row.token)), new Set([tokens.get(owner.id), tokens.get(editor.id), tokens.get(viewer.id)]));
      const personalTokens = await push.listActiveDevicePushTokens(binding, owner.id);
      assert.deepEqual(personalTokens.map((row) => row.token), [tokens.get(owner.id)]);
      assert.equal(Object.hasOwn(personalTokens[0], "ownerUserId"), false);
      const opaqueOrganizationId = crypto.randomUUID();
      await sql.exec(
        `INSERT INTO "user" (id, kind, email, name, owner_user_id, created_at, updated_at)
         VALUES ($1, 'organization', NULL, 'Opaque team', $2, now(), now())`,
        opaqueOrganizationId, owner.id,
      );
      for (const actor of [owner, viewer])
        await sql.exec(`INSERT INTO organization_members (organization_id, user_id, role, created_at) VALUES ($1, $2, 'editor', now())`, opaqueOrganizationId, actor.id);
      assert.deepEqual(
        new Set((await push.listActiveDevicePushTokens(binding, opaqueOrganizationId)).map((row) => row.ownerUserId)),
        new Set([owner.id, viewer.id]),
      );
      await sql.exec(`DELETE FROM organization_members WHERE organization_id = $1 AND user_id = $2`, shared.id, viewer.id);
      assert.equal((await push.listActiveDevicePushTokens(binding, shared.id)).some((row) => row.ownerUserId === viewer.id), false);
      await sql.exec(`INSERT INTO organization_members (organization_id, user_id, role, created_at) VALUES ($1, $2, 'viewer', now())`, shared.id, viewer.id);
    });

    await t.test("only owners manage members and ownership survives transfer and member departure", async () => {
      await assert.rejects(() => organization.updateOrganization(binding, editor.id, shared.id, "Hijacked"), /Only the team owner/);
      await assert.rejects(() => organization.removeOrganizationMember(environment, editor.id, shared.id, viewer.id), /Only the team owner/);
      await assert.rejects(() => organization.removeOrganizationMember(environment, owner.id, shared.id, owner.id), /Transfer ownership/);
      await sql.exec(`UPDATE "user" SET deletion_requested_at = now() WHERE id = $1`, viewer.id);
      await assert.rejects(() => organization.updateOrganizationMemberRole(environment, owner.id, shared.id, viewer.id, "owner"), /Member not found/);
      await sql.exec(`UPDATE "user" SET deletion_requested_at = NULL WHERE id = $1`, viewer.id);
      await organization.updateOrganizationMemberRole(environment, owner.id, shared.id, editor.id, "owner");
      assert.equal((await context.getTenantContextById(binding, editor.id, shared.id)).role, "owner");
      assert.equal((await context.getTenantContextById(binding, owner.id, shared.id)).role, "editor");
      await organization.removeOrganizationMember(environment, owner.id, shared.id, owner.id);
      await assert.rejects(() => context.getTenantContextById(binding, owner.id, shared.id), /no longer have access/);
      assert.equal((await new PostgresStore(binding, shared.id).sql.exec(`SELECT id FROM projects`)).length, 1);
      const [account] = await sql.exec(`SELECT kind, owner_user_id FROM "user" WHERE id = $1`, shared.id);
      assert.deepEqual(account, { kind: "organization", owner_user_id: editor.id });
      assert.equal((await sql.exec(`SELECT role FROM organization_members WHERE organization_id = $1 AND user_id = $2`, shared.id, editor.id))[0].role, "editor");
      const detail = await organization.getOrganization(binding, editor.id, shared.id);
      assert.equal(detail.members.find((member) => member.userId === editor.id).role, "owner");
      assert.ok(disconnected.some(([, id]) => id === owner.id));
    });

    await t.test("rejects new organization ownership for accounts pending deletion", async () => {
      await sql.exec(`UPDATE "user" SET deletion_requested_at = now() WHERE id = $1`, outsider.id);
      await assert.rejects(() => organization.createOrganization(environment, outsider, "Blocked"), /unavailable/i);
      await sql.exec(`UPDATE "user" SET deletion_requested_at = NULL WHERE id = $1`, outsider.id);
    });

    await t.test("organization deletion immediately blocks access and retries cleanup while retaining billing", async () => {
      failPurge = true;
      assert.equal(await organization.requestOrganizationDeletion(binding, editor.id, shared.id), "accepted");
      await assert.rejects(() => context.getTenantContextById(binding, editor.id, shared.id), /no longer have access/);
      assert.equal((await organization.listSpaces(binding, editor)).spaces.some((space) => space.id === shared.id), false);
      const [pending] = await sql.exec(`SELECT deletion_requested_at, deleted_at, deletion_processing_at FROM "user" WHERE id = $1`, shared.id);
      assert.ok(pending.deletion_requested_at);
      assert.equal(pending.deleted_at, null);
      assert.equal(pending.deletion_processing_at, null);
      assert.equal((await pushTokensForShared()).length, 0);
      assert.equal(purged.includes(shared.id), false);
      await assert.rejects(() => organization.processOrganizationDeletion(environment, shared.id), /temporary cleanup failure/);
      assert.equal(await organization.requestOrganizationDeletion(binding, editor.id, shared.id), "accepted");
      await organization.processOrganizationDeletion(environment, shared.id);
      const [record] = await sql.exec(`SELECT kind, deleted_at, deletion_completed_at FROM "user" WHERE id = $1`, shared.id);
      assert.ok(record.deleted_at);
      assert.ok(record.deletion_completed_at);
      assert.equal(purged.filter((id) => id === shared.id).length, 2);
      assert.equal(record.kind, "organization");
      assert.equal(await organization.requestOrganizationDeletion(binding, editor.id, shared.id), "completed");
      assert.equal((await sql.exec(`SELECT user_id FROM user_entitlements WHERE user_id = $1`, shared.id)).length, 1);
    });

    await t.test("internal organization cleanup ignores people and active tenants and claims each pending deletion once", async () => {
      const cleanupOwner = await user("CleanupOwner");
      const team = await organization.createOrganization(environment, cleanupOwner, "Cleanup team");
      await organization.processOrganizationDeletion(environment, owner.id);
      await organization.processOrganizationDeletion(environment, team.id);
      assert.equal(purged.includes(owner.id), false);
      assert.equal(purged.includes(team.id), false);
      let release;
      purgeGate = new Promise((resolve) => { release = resolve; });
      const entered = new Promise((resolve) => { purgeEntered = resolve; });
      await organization.requestOrganizationDeletion(binding, cleanupOwner.id, team.id);
      const deleting = organization.processOrganizationDeletion(environment, team.id);
      try {
        await entered;
        await organization.processOrganizationDeletion(environment, team.id);
        assert.equal(purged.filter((id) => id === team.id).length, 1);
      } finally {
        release();
        await deleting;
        purgeGate = undefined;
        purgeEntered = undefined;
      }
      await organization.processOrganizationDeletion(environment, team.id);
      assert.equal(purged.filter((id) => id === team.id).length, 1);
      const [completed] = await sql.exec(`SELECT deleted_at, deletion_completed_at, deletion_processing_at FROM "user" WHERE id = $1`, team.id);
      assert.ok(completed.deleted_at);
      assert.ok(completed.deletion_completed_at);
      assert.equal(completed.deletion_processing_at, null);
    });

    const limitError = (error) => error instanceof context.TenantAccessError && error.status === 409 && error.code === sharedOrganizations.ORGANIZATION_LIMIT_ERROR_CODE;
    const availability = async (actor) => (await organization.listSpaces(binding, actor)).organizationCreation;
    async function plan(accountId, value, overrideJson = null) {
      await sql.exec(
        `INSERT INTO user_entitlements (user_id, override_json, current_period_start, current_period_end, created_at, updated_at)
         VALUES ($1, $2, now(), now() + interval '1 month', now(), now())
         ON CONFLICT (user_id) DO UPDATE SET override_json = excluded.override_json, updated_at = now()`,
        accountId, overrideJson,
      );
      await sql.exec(
        `INSERT INTO billing_subscriptions (id, user_id, provider, provider_subscription_id, plan, status, current_period_start, current_period_end, environment, created_at, updated_at)
         VALUES ($1, $2, 'stripe', $1, $3, 'active', now(), now() + interval '1 month', 'test', now(), now())
         ON CONFLICT (id) DO UPDATE SET plan = excluded.plan, updated_at = now()`,
        `plan:${accountId}`, accountId, value,
      );
    }
    async function join(organizationId, actor, role = "editor") {
      await sql.exec(`INSERT INTO organization_members (organization_id, user_id, role, created_at) VALUES ($1, $2, $3, now())`, organizationId, actor.id, role);
    }
    async function owned(actor) {
      return sql.exec(`SELECT id FROM "user" WHERE kind = 'organization' AND owner_user_id = $1 AND deletion_requested_at IS NULL AND deleted_at IS NULL`, actor.id);
    }

    await t.test("Free owners count paid teams and purchased credits do not raise the personal allowance", async () => {
      const actor = await user("FreeQuotaOwner");
      assert.deepEqual(await availability(actor), { allowed: true, plan: "free", ownedCount: 0, limit: 1 });
      const first = await organization.createOrganization(environment, actor, "First team");
      await new PostgresStore(binding, actor.id).sql.exec(`INSERT INTO credit_wallets (balance, granted) VALUES (100000, 100000)`);
      for (const teamPlan of ["pro", "max"]) {
        await plan(first.id, teamPlan, JSON.stringify({ plan: "max" }));
        assert.deepEqual(await availability(actor), { allowed: false, plan: "free", ownedCount: 1, limit: 1 });
        await assert.rejects(() => organization.createOrganization(environment, actor, "Paid teams still count"), limitError);
      }
      assert.equal((await owned(actor)).length, 1);
      await organization.updateOrganizationMemberRole(environment, actor.id, first.id, actor.id, "owner");
      assert.equal((await owned(actor)).length, 1);
    });

    await t.test("Pro owners can own five teams across all team plans and reject a sixth", async () => {
      const actor = await user("ProQuotaOwner");
      await plan(actor.id, "free", JSON.stringify({ plan: "pro" }));
      await sql.exec(`INSERT INTO billing_subscriptions (id, user_id, provider, provider_subscription_id, plan, status, current_period_start, current_period_end, environment, created_at, updated_at) VALUES ($1, $2, 'stripe', $1, 'pro', 'canceled', now(), now() + interval '20 days', 'production', now(), now())`, crypto.randomUUID(), actor.id);
      for (const [index, teamPlan] of ["free", "pro", "max", "free", "max"].entries()) {
        assert.deepEqual(await availability(actor), { allowed: true, plan: "pro", ownedCount: index, limit: 5 });
        const team = await organization.createOrganization(environment, actor, `Pro owner's team ${index + 1}`);
        await plan(team.id, teamPlan);
        if (index === 3) await sql.exec(`DELETE FROM user_entitlements WHERE user_id = $1`, team.id);
      }
      assert.deepEqual(await availability(actor), { allowed: false, plan: "pro", ownedCount: 5, limit: 5 });
      await assert.rejects(() => organization.createOrganization(environment, actor, "Sixth team"), limitError);
      assert.equal((await owned(actor)).length, 5);
    });

    await t.test("Max owners can create their hundredth team and reject the hundred-and-first", async () => {
      const actor = await user("MaxQuotaOwner");
      await plan(actor.id, "max");
      for (let index = 0; index < 99; index++)
        await organization.createOrganization(environment, actor, `Max owner's team ${index + 1}`);
      assert.deepEqual(await availability(actor), { allowed: true, plan: "max", ownedCount: 99, limit: 100 });
      await organization.createOrganization(environment, actor, "Hundredth team");
      assert.deepEqual(await availability(actor), { allowed: false, plan: "max", ownedCount: 100, limit: 100 });
      await assert.rejects(() => organization.createOrganization(environment, actor, "Hundred-and-first team"), limitError);
      assert.equal((await owned(actor)).length, 100);
    });

    await t.test("uses personal effective plans for upgrades, administrative overrides and quota-only grants", async () => {
      const actor = await user("OverrideOwner");
      await organization.createOrganization(environment, actor, "Initial team");
      await plan(actor.id, "free", JSON.stringify({ aiCredits: 100000 }));
      assert.deepEqual(await availability(actor), { allowed: false, plan: "free", ownedCount: 1, limit: 1 });
      await assert.rejects(() => organization.createOrganization(environment, actor, "Credits are not a paid plan"), limitError);
      await plan(actor.id, "free", JSON.stringify({ plan: "pro", aiCredits: 100000 }));
      assert.deepEqual(await availability(actor), { allowed: true, plan: "pro", ownedCount: 1, limit: 5 });
      await organization.createOrganization(environment, actor, "Team enabled by personal override");
      await plan(actor.id, "max", JSON.stringify({ plan: "free" }));
      assert.deepEqual(await availability(actor), { allowed: true, plan: "max", ownedCount: 2, limit: 100 });
      await plan(actor.id, "free", JSON.stringify({ plan: "max" }));
      assert.deepEqual(await availability(actor), { allowed: true, plan: "max", ownedCount: 2, limit: 100 });
    });

    await t.test("personal downgrades preserve existing teams and content while blocking creation and transfers", async () => {
      const actor = await user("DowngradeOwner");
      const giver = await user("DowngradeTransferGiver");
      await plan(actor.id, "pro");
      const first = await organization.createOrganization(environment, actor, "Retained first team");
      await organization.createOrganization(environment, actor, "Retained second team");
      const tenantSql = new PostgresStore(binding, first.id).sql;
      await tenantSql.exec(`INSERT INTO projects (id, name) VALUES ('retained', 'Retained project')`);
      const incoming = await organization.createOrganization(environment, giver, "Incoming paid team");
      await plan(incoming.id, "max");
      await join(incoming.id, actor);
      await plan(actor.id, "free");
      assert.deepEqual(await availability(actor), { allowed: false, plan: "free", ownedCount: 2, limit: 1 });
      await assert.rejects(() => organization.createOrganization(environment, actor, "Downgrade cannot add another"), limitError);
      await assert.rejects(() => organization.updateOrganizationMemberRole(environment, giver.id, incoming.id, actor.id, "owner"), limitError);
      assert.equal((await owned(actor)).length, 2);
      assert.equal((await tenantSql.exec(`SELECT id FROM projects WHERE id = 'retained'`)).length, 1);
      await organization.updateOrganization(binding, actor.id, first.id, "Still editable after downgrade");
      assert.equal((await organization.getOrganization(binding, actor.id, first.id)).organization.name, "Still editable after downgrade");
      await plan(actor.id, "pro");
      assert.deepEqual(await availability(actor), { allowed: true, plan: "pro", ownedCount: 2, limit: 5 });
      await organization.updateOrganizationMemberRole(environment, giver.id, incoming.id, actor.id, "owner");
      assert.equal((await owned(actor)).length, 3);
      assert.equal(await entitlements.resolveUserPlan(new PostgresStore(binding), incoming.id), "max");
    });

    await t.test("missing personal entitlements use Free and pending or completed team deletions free ownership slots", async () => {
      const actor = await user("DeletionQuotaOwner");
      const first = await organization.createOrganization(environment, actor, "Missing personal entitlement");
      assert.equal((await sql.exec(`SELECT user_id FROM user_entitlements WHERE user_id = $1`, actor.id)).length, 0);
      await sql.exec(`DELETE FROM user_entitlements WHERE user_id = $1`, first.id);
      assert.deepEqual(await availability(actor), { allowed: false, plan: "free", ownedCount: 1, limit: 1 });
      await assert.rejects(() => organization.createOrganization(environment, actor, "Missing is still Free"), limitError);
      await sql.exec(`UPDATE "user" SET deletion_requested_at = now() WHERE id = $1`, first.id);
      assert.deepEqual(await availability(actor), { allowed: true, plan: "free", ownedCount: 0, limit: 1 });
      const second = await organization.createOrganization(environment, actor, "Replacement while cleanup pending");
      await sql.exec(`UPDATE "user" SET deletion_requested_at = now(), deleted_at = now(), deletion_completed_at = now() WHERE id = $1`, second.id);
      assert.deepEqual(await availability(actor), { allowed: true, plan: "free", ownedCount: 0, limit: 1 });
      await organization.createOrganization(environment, actor, "Replacement after cleanup");
      assert.deepEqual(await availability(actor), { allowed: false, plan: "free", ownedCount: 1, limit: 1 });
    });

    await t.test("joining teams does not consume ownership allowance even when the member owns their limit", async () => {
      const owner = await user("JoiningTeamOwner");
      const member = await user("JoiningMember");
      const team = await organization.createOrganization(environment, owner, "Joined team");
      const invitation = await organization.inviteOrganizationMember(environment, owner, team.id, { email: member.email, role: "viewer", locale: "en" });
      await organization.acceptOrganizationInvitation(environment, member, invitation.invitation.id);
      assert.deepEqual(await availability(member), { allowed: true, plan: "free", ownedCount: 0, limit: 1 });
      await organization.createOrganization(environment, member, "Member's own team");
      assert.deepEqual(await availability(member), { allowed: false, plan: "free", ownedCount: 1, limit: 1 });
      const anotherOwner = await user("AnotherJoiningOwner");
      const another = await organization.createOrganization(environment, anotherOwner, "Another joined team");
      const nextInvitation = await organization.inviteOrganizationMember(environment, anotherOwner, another.id, { email: member.email, role: "editor", locale: "en" });
      await organization.acceptOrganizationInvitation(environment, member, nextInvitation.invitation.id);
      assert.equal((await owned(member)).length, 1);
      assert.deepEqual(await availability(member), { allowed: false, plan: "free", ownedCount: 1, limit: 1 });
    });

    await t.test("all incoming team plans obey the recipient's personal cap and failed transfers are atomic", async () => {
      const giver = await user("TransferGiver");
      const receiver = await user("TransferReceiver");
      const incoming = await organization.createOrganization(environment, giver, "Incoming team");
      await organization.createOrganization(environment, receiver, "Receiver's existing team");
      await join(incoming.id, receiver, "viewer");
      const before = disconnected.length;
      for (const teamPlan of ["free", "pro", "max"]) {
        await plan(incoming.id, teamPlan);
        await assert.rejects(() => organization.updateOrganizationMemberRole(environment, giver.id, incoming.id, receiver.id, "owner"), limitError);
        assert.equal((await organization.getOrganization(binding, giver.id, incoming.id)).organization.role, "owner");
        assert.equal((await context.getTenantContextById(binding, receiver.id, incoming.id)).role, "viewer");
        assert.equal(disconnected.length, before);
      }
      await plan(receiver.id, "pro");
      await organization.updateOrganizationMemberRole(environment, giver.id, incoming.id, receiver.id, "owner");
      assert.equal((await organization.getOrganization(binding, receiver.id, incoming.id)).organization.role, "owner");
      assert.deepEqual(await availability(receiver), { allowed: true, plan: "pro", ownedCount: 2, limit: 5 });
      assert.deepEqual(await availability(giver), { allowed: true, plan: "free", ownedCount: 0, limit: 1 });
      await assert.rejects(() => organization.createOrganization(environment, incoming, "Organizations cannot own teams"), /unavailable/);
    });

    await t.test("concurrent creations serialize at Free and Pro ownership limits", async () => {
      for (const [personalPlan, limit] of [["free", 1], ["pro", 5]]) {
        const actor = await user(`ConcurrentCreator${personalPlan}`);
        await plan(actor.id, personalPlan);
        for (let index = 0; index < limit - 1; index++)
          await organization.createOrganization(environment, actor, `Existing ${index + 1}`);
        const results = await Promise.allSettled([
          organization.createOrganization(environment, actor, "Concurrent one"),
          organization.createOrganization(environment, actor, "Concurrent two"),
        ]);
        assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
        assert.ok(limitError(results.find((result) => result.status === "rejected").reason));
        assert.equal((await owned(actor)).length, limit);
      }
    });

    await t.test("a simultaneous creation and incoming paid transfer cannot exceed the Pro cap", async () => {
      const giver = await user("ConcurrentTransferGiver");
      const receiver = await user("ConcurrentTransferReceiver");
      await plan(receiver.id, "pro");
      for (let index = 0; index < 4; index++)
        await organization.createOrganization(environment, receiver, `Existing ${index + 1}`);
      const incoming = await organization.createOrganization(environment, giver, "Concurrent incoming team");
      await plan(incoming.id, "max");
      await join(incoming.id, receiver);
      const results = await Promise.allSettled([
        organization.createOrganization(environment, receiver, "Concurrent create"),
        organization.updateOrganizationMemberRole(environment, giver.id, incoming.id, receiver.id, "owner"),
      ]);
      assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
      assert.ok(limitError(results.find((result) => result.status === "rejected").reason));
      assert.deepEqual(await availability(receiver), { allowed: false, plan: "pro", ownedCount: 5, limit: 5 });
    });

    await t.test("competing paid transfers serialize and opposite transfers with capacity avoid deadlocks", async () => {
      const a = await user("OppositeTransferA");
      const b = await user("OppositeTransferB");
      const receiver = await user("OppositeTransferReceiver");
      const aTeam = await organization.createOrganization(environment, a, "A team");
      const bTeam = await organization.createOrganization(environment, b, "B team");
      await plan(aTeam.id, "pro");
      await plan(bTeam.id, "max");
      for (const team of [aTeam, bTeam]) await join(team.id, receiver);
      const results = await Promise.allSettled([
        organization.updateOrganizationMemberRole(environment, a.id, aTeam.id, receiver.id, "owner"),
        organization.updateOrganizationMemberRole(environment, b.id, bTeam.id, receiver.id, "owner"),
      ]);
      assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
      assert.ok(limitError(results.find((result) => result.status === "rejected").reason));
      assert.equal((await owned(receiver)).length, 1);
      const x = await user("PaidTransferX");
      const y = await user("PaidTransferY");
      await plan(x.id, "pro");
      await plan(y.id, "pro");
      const xTeam = await organization.createOrganization(environment, x, "X paid team");
      const yTeam = await organization.createOrganization(environment, y, "Y paid team");
      await plan(xTeam.id, "pro");
      await plan(yTeam.id, "max");
      await join(xTeam.id, y);
      await join(yTeam.id, x);
      await Promise.all([
        organization.updateOrganizationMemberRole(environment, x.id, xTeam.id, y.id, "owner"),
        organization.updateOrganizationMemberRole(environment, y.id, yTeam.id, x.id, "owner"),
      ]);
      assert.equal((await context.getTenantContextById(binding, y.id, xTeam.id)).role, "owner");
      assert.equal((await context.getTenantContextById(binding, x.id, yTeam.id)).role, "owner");
      assert.equal((await owned(x)).length, 1);
      assert.equal((await owned(y)).length, 1);
    });
  } finally {
    await fixture.drop();
  }
});
