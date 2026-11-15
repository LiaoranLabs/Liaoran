import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import ts from "typescript";
import { BackofficeDeleteAccountRequestSchema } from "../../../../packages/shared/src/backoffice.ts";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../../..", import.meta.url));
function load(file, dependencies = {}, fetcher = globalThis.fetch) {
  const source = readFileSync(resolve(root, file), "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const module = { exports: {} };
  new Function("exports", "module", "require", "fetch", output)(
    module.exports,
    module,
    (name) => (name in dependencies ? dependencies[name] : require(name)),
    fetcher,
  );
  return module.exports;
}
const shared = load("../packages/shared/src/privacy.ts");
const cors = () =>
  load("cloud/src/lib/cors.ts", {
    "./origin": load("cloud/src/lib/origin.ts"),
  });
const backups = () =>
  load("cloud/src/agent/sandbox/backups.ts", { "./staging.ts": {} });
const operators = {
  eq: (column, value) => ({ column, value }),
  and: (...clauses) => clauses,
  or: (...clauses) => clauses,
  isNull: (column) => column,
  isNotNull: (column) => column,
  getTableName: (table) => table.name,
};

function consentFixture() {
  const records = new Map();
  const calls = [];
  const service = load("cloud/src/services/ai-consent.ts", {
    "@liaoran/shared": shared,
    "../lib/billing/config": {
      envString: (env, name) => env?.[name]?.trim() || null,
    },
    "../db/postgres": {
      PostgresStore: class {
        constructor(_, userId) {
          this.sql = {
            exec: async (statement, key, value) => {
              assert.equal(key, "account:agreement");
              if (statement.startsWith("SELECT"))
                return records.has(userId)
                  ? [{ value: records.get(userId) }]
                  : [];
              records.set(userId, value);
              return [];
            },
          };
        }
      },
    },
    "../lib/account-state": {
      assertTenantAvailable: async (_, userId) => {
        calls.push(userId);
        if (userId === "deleted") throw new Error("Account is unavailable");
      },
    },
  });
  return { service, records, calls };
}

test("registration agreement is per user and blocks AI until accepted", async () => {
  const { service, calls } = consentFixture();
  assert.equal(await service.hasAcceptedAgreement({}, "alice"), false);
  await assert.rejects(service.assertAiConsent({}, "alice"), {
    name: "AiConsentRequiredError",
  });
  await service.acceptRegistrationAgreement(
    {},
    "alice",
    shared.PRIVACY_POLICY_VERSION,
  );
  await service.assertAiConsent({}, "alice");
  await assert.rejects(service.assertAiConsent({}, "bob"), {
    name: "AiConsentRequiredError",
  });
  await assert.rejects(service.assertAiConsent({}, "deleted"), /unavailable/);
  assert.ok(calls.includes("deleted"));
});

test("consent follows the policy version", async () => {
  const { service, records } = consentFixture();
  await service.acceptRegistrationAgreement(
    {},
    "alice",
    shared.PRIVACY_POLICY_VERSION,
  );
  const saved = JSON.parse(records.get("alice"));
  assert.equal(saved.version, shared.PRIVACY_POLICY_VERSION);
  assert.ok(Number.isFinite(Date.parse(saved.acceptedAt)));
  assert.equal(await service.hasAcceptedAgreement({}, "alice"), true);
  await assert.rejects(
    service.acceptRegistrationAgreement({}, "alice", "old-policy"),
    /changed/,
  );
  for (const value of [
    JSON.stringify({ version: "old-policy", acceptedAt: saved.acceptedAt }),
    JSON.stringify({
      version: shared.PRIVACY_POLICY_VERSION,
      acceptedAt: "invalid",
    }),
    "invalid JSON",
  ]) {
    records.set("alice", value);
    await assert.rejects(service.assertAiConsent({}, "alice"), {
      name: "AiConsentRequiredError",
    });
  }
});

async function registrationAuthFixture() {
  const consent = consentFixture();
  let oauthState = null;
  const { createAuth } = load("cloud/src/lib/auth-server.ts", {
    "./account-state": {
      reactivateAccount: async (_, id) => id !== "deleted",
    },
    "@liaoran/shared": {
      INTERNAL_AUTH_EMAIL_DOMAIN: "identity.invalid",
      PRIVACY_POLICY_VERSION: shared.PRIVACY_POLICY_VERSION,
    },
    "@liaoran/shared/locales": { getPreferredLocale: () => "en" },
    "better-auth": { betterAuth: (options) => options },
    "better-auth/adapters/drizzle": { drizzleAdapter: () => ({}) },
    "better-auth/api": {
      createAuthMiddleware: (handler) => handler,
      getOAuthState: async () => oauthState,
      APIError: class extends Error {
        constructor(_, body) {
          super(body.message);
          this.code = body.code;
        }
      },
    },
    "better-auth/plugins": { bearer: () => ({}), emailOTP: () => ({}) },
    "../db": { createGlobalDb: () => ({}) },
    "../db/schema/global": {},
    "./agent-language": {},
    "./auth-emails": {},
    "./auth-rate-limit": { OTP_SEND_PATHS: new Set() },
    "./backoffice/admin": {
      assertBetterAuthNewSessionIsEnabled: async () => {},
    },
    "./base64url": {},
    "./email": {},
    "./log": {},
    "./origin": load("cloud/src/lib/origin.ts"),
    "../services/ai-consent": consent.service,
  });
  const options = await createAuth({
    HYPERDRIVE: {},
    IS_DEV: "1",
    BETTER_AUTH_URL: "https://liaoran.com",
  });
  return {
    ...consent,
    hooks: options.hooks,
    createSession: options.databaseHooks.session.create.before,
    setOAuthState: (value) => {
      oauthState = value;
    },
  };
}

test("email and native social sign-in require the current displayed agreement", async () => {
  const fixture = await registrationAuthFixture();
  for (const path of ["/sign-in/email-otp", "/sign-in/social"]) {
    for (const version of [
      undefined,
      "outdated",
      shared.PRIVACY_POLICY_VERSION,
    ]) {
      const body = path.endsWith("social")
        ? { additionalData: { agreementVersion: version } }
        : { agreementVersion: version };
      const request = { path, body, context: {} };
      if (version !== shared.PRIVACY_POLICY_VERSION) {
        await assert.rejects(fixture.hooks.before(request), {
          code: "AGREEMENT_REQUIRED",
        });
        continue;
      }
      await fixture.hooks.before(request);
      assert.equal(fixture.records.size, path.endsWith("social") ? 1 : 0);
      request.context.newSession = {
        user: { id: path.endsWith("social") ? "bob" : "alice" },
      };
      await fixture.hooks.after(request);
      await fixture.service.assertAiConsent(
        {},
        request.context.newSession.user.id,
      );
    }
  }
  assert.equal(fixture.records.size, 2);
});

test("OAuth callback acceptance uses verified state and refresh never implies agreement", async () => {
  const fixture = await registrationAuthFixture();
  fixture.setOAuthState({ agreementVersion: shared.PRIVACY_POLICY_VERSION });
  await fixture.hooks.after({
    path: "/callback/google",
    context: { newSession: { user: { id: "alice" } } },
  });
  await fixture.service.assertAiConsent({}, "alice");
  const saved = fixture.records.get("alice");
  await fixture.hooks.after({
    path: "/get-session",
    context: { newSession: { user: { id: "bob" } } },
  });
  assert.equal(fixture.records.get("alice"), saved);
  assert.equal(fixture.records.size, 1);
  fixture.setOAuthState(null);
  await fixture.hooks.after({
    path: "/callback/google",
    context: { newSession: { user: { id: "bob" } } },
  });
  assert.equal(fixture.records.has("bob"), false);
  fixture.setOAuthState({ agreementVersion: "outdated" });
  await assert.rejects(
    fixture.hooks.after({
      path: "/callback/google",
      context: { newSession: { user: { id: "carol" } } },
    }),
    /changed/,
  );
  assert.equal(fixture.records.has("carol"), false);
  await assert.rejects(
    fixture.createSession({ userId: "deleted" }),
    /unavailable/,
  );
});

test("missing and deleted accounts cannot use an otherwise valid session", async () => {
  const service = load("cloud/src/lib/account-state.ts", {
    "@liaoran/shared": shared,
    "../db/postgres": {
      PostgresStore: class {
        sql = {
          exec: async (_, userId) =>
            userId === "active" ? [{ id: userId }] : [],
        };
      },
    },
  });
  await service.assertAccountAvailable({}, "active");
  for (const userId of ["deleted", "missing"])
    await assert.rejects(
      service.assertAccountAvailable({}, userId),
      (error) => error.status === 401,
    );
});

function deletionFixture({
  kind = "person",
  failProvider = false,
  failSubscriptionUpdate = false,
  failEmail = false,
  sandboxes = [],
  latestBackupJson = null,
} = {}) {
  const state = {
    request: {
      userId: "alice",
      deletedAt: null,
      deletionEmail: "alice@example.com",
    },
    claimed: false,
    subscriptions: [
      {
        id: "stripe-subscription",
        provider: "stripe",
        providerSubscriptionId: "sub_alice",
        status: "active",
      },
    ],
    providerCalls: [],
    runs: [{ id: "run-1" }],
    anonymized: false,
    providerFails: failProvider,
    subscriptionUpdateFails: failSubscriptionUpdate,
    remotelyCanceled: false,
    emailFails: failEmail,
    calls: [],
    removedBackups: [],
  };
  const tables = Object.fromEntries(
    [
      "account",
      "billingSubscriptions",
      "organizationMembers",
      "user",
      "session",
      "pushInstallations",
      "contentReports",
    ].map((name) => [name, { name, userId: `${name}.user_id`, organizationId: `${name}.organization_id` }]),
  );
  const tenant = Object.fromEntries(
    [
      ["projects", "projects"],
      ["projectWorkspaces", "project_workspaces"],
      ["projectAgents", "project_agents"],
      ["sections", "sections"],
      ["tasks", "tasks"],
      ["labels", "labels"],
      ["taskLabels", "task_labels"],
      ["taskMembers", "task_members"],
      ["comments", "comments"],
      ["notifications", "notifications"],
      ["sandboxes", "sandboxes"],
      ["agentTasks", "agent_tasks"],
      ["workspaceFileShares", "workspace_file_shares"],
      ["agents", "agents"],
      ["syncTenantState", "sync_tenant_state"],
      ["syncEntityChanges", "sync_entity_changes"],
      ["syncBatchReceipts", "sync_batch_receipts"],
      ["aiDecisions", "ai_decisions"],
    ].map(([key, name]) => [key, { name, id: "id" }]),
  );
  function query(table) {
    const rows = () =>
      table === tables.user
        ? [state.request]
        : table === tenant.agentTasks
          ? state.runs
          : table === tables.billingSubscriptions
            ? state.subscriptions
            : [];
    const builder = {
      where: () => builder,
      limit: async () => rows(),
      then: (fulfilled) => Promise.resolve(rows()).then(fulfilled),
    };
    return builder;
  }
  const db = {
    select: () => ({ from: query }),
    update: (table) => ({
      set: (values) => ({
        where: async () => {
          if (table === tables.user)
            return Object.assign(state.request, values);
          if (state.subscriptionUpdateFails) {
            state.subscriptionUpdateFails = false;
            throw new Error("Billing update failed");
          }
          state.subscriptions.forEach((row) => Object.assign(row, values));
        },
      }),
    }),
  };
  class Store {
    constructor(_, tenantKey) {
      this.tenantKey = tenantKey;
    }
    transaction = async (run) => run();
    sql = {
      exec: async (sql, parameter, notified) => {
        state.calls.push(sql);
        if (sql.startsWith('SELECT kind FROM "user"')) return [{ kind }];
        if (
          sql.startsWith('UPDATE "user" SET deletion_processing_at = now()')
        ) {
          if (
            state.claimed ||
            (state.request.deletedAt &&
              (!state.request.deletionEmail ||
                state.request.deletionNotifiedAt ||
                Date.now() - state.request.deletedAt > 7 * 86_400_000))
          )
            return [];
          state.claimed = true;
          return [
            {
              deleted_at: state.request.deletedAt,
              deletion_email: state.request.deletionEmail,
            },
          ];
        }
        if (sql.includes("SET deletion_processing_at = NULL")) {
          state.claimed = false;
          if (notified) state.request.deletionNotifiedAt = new Date();
        }
        if (sql.startsWith("DELETE FROM agent_tasks WHERE id"))
          state.runs = state.runs.filter((run) => run.id !== parameter);
        if (sql.startsWith('UPDATE "user" SET email')) {
          state.anonymized = true;
          state.request.deletedAt = new Date();
        }
        return [];
      },
    };
  }
  const env = {
    BACKUP_BUCKET: {
      delete: async (keys) => state.removedBackups.push(...keys),
    },
    HYPERDRIVE: {},
    REVENUECAT_SECRET_API_KEY: "secret",
    STRIPE_SECRET_KEY: "sk_test_secret",
    UserData: {
      getByName: () => ({
        pauseForAccountDeletion: async () => state.calls.push("pause"),
        finishAccountDeletion: async () => state.calls.push("finish"),
      }),
    },
    UserWorkspace: "workspace",
    LiaoranTaskAgent: "agent",
  };
  const service = load(
    "cloud/src/services/account-deletion.ts",
    {
      "../agent/sandbox/backups": backups(),
      agents: {
        getAgentByName: async (namespace) =>
          namespace === "workspace"
            ? {
                purgeForAccountDeletion: async () =>
                  state.calls.push("workspace"),
              }
            : {
                abort: async () => state.calls.push("abort"),
                wipe: async () => {},
                gcDestroy: async () => state.calls.push("destroy"),
              },
      },
      "drizzle-orm": operators,
      "../db": { createGlobalDb: () => db, getTenantDb: async () => db },
      "./organization": {
        processOrganizationDeletion: async () => state.calls.push("organization-purge"),
      },
      "../db/postgres": { PostgresStore: Store },
      "../db/schema/global": tables,
      "../db/schema/tenant": tenant,
      "../agent/sandbox/registry": {
        listSandboxes: async () => sandboxes,
        getSandboxRow: async () => ({ backupJson: latestBackupJson }),
      },
      "../agent/sandbox/provision": {
        getUserSandbox: () => ({
          purge: async (options) =>
            state.calls.push(
              options.discardWorkspace ? "discard-sandbox" : "sync-sandbox",
            ),
        }),
      },
      "../lib/auth-server": {},
      "../lib/base64url": {},
      "../lib/email": {
        sendEmail: async () => {
          state.calls.push("email");
          return !state.emailFails;
        },
      },
      "../lib/log": { log: { error: () => {} } },
      "../lib/billing/config": { envString: () => undefined },
      "./ai-consent": { AGREEMENT_PREFERENCE_KEY: "account:agreement" },
      "@liaoran/shared": {
        INTERNAL_AUTH_EMAIL_DOMAIN: "identity.invalid",
        ACCOUNT_DELETION_GRACE_DAYS: 30,
      },
    },
    async (url, options) => {
      const method = options.method ?? "GET";
      state.providerCalls.push({ url, method, body: options.body?.toString() });
      if (method === "GET")
        return Response.json({
          status: state.remotelyCanceled ? "canceled" : "active",
        });
      if (state.providerFails) return new Response("", { status: 503 });
      if (state.remotelyCanceled) return new Response("", { status: 400 });
      state.remotelyCanceled = true;
      return new Response("", { status: 200 });
    },
  );
  return { state, env, service };
}

test("organization deletion dispatches to organization cleanup without personal notifications", async () => {
  const { service, state, env } = deletionFixture({ kind: "organization" });
  await service.processAccountDeletion(env, "org_team");
  assert.ok(state.calls.includes("organization-purge"));
  assert.equal(state.calls.includes("email"), false);
  assert.equal(state.anonymized, false);
  assert.equal(state.calls.includes("pause"), false);
});

test("organization resource cleanup preserves its identity and financial tables", async () => {
  const { service, state, env } = deletionFixture({ kind: "organization" });
  await service.purgeOrganizationResources(env, "org_team");
  assert.ok(state.calls.includes("pause"));
  assert.ok(state.calls.includes("finish"));
  assert.ok(state.calls.some((statement) => statement.startsWith("DELETE FROM organization_members WHERE organization_id")));
  assert.equal(state.anonymized, false);
  assert.equal(state.calls.includes("email"), false);
  for (const table of ["user_entitlements", "billing_subscriptions", "credit_wallets", "credit_topups", "credit_transactions", "session", "account"])
    assert.equal(state.calls.some((statement) => statement.startsWith(`DELETE FROM "${table}"`)), false, table);
});

test("failed subscription cancellation keeps the account queued and retries remaining work", async () => {
  const { service, state, env } = deletionFixture({ failProvider: true });
  await assert.rejects(service.processAccountDeletion(env, "alice"), /503/);
  assert.equal(state.anonymized, false);
  assert.equal(state.request.deletedAt, null);
  assert.equal(state.claimed, false);
  assert.equal(state.runs.length, 0);
  state.providerFails = false;
  await service.processAccountDeletion(env, "alice");
  assert.equal(state.anonymized, true);
  assert.ok(state.request.deletedAt);
  assert.ok(state.request.deletionNotifiedAt);
  assert.equal(state.request.deletionEmail, "alice@example.com");
  assert.equal(state.calls.filter((call) => call === "destroy").length, 1);
  assert.equal(state.subscriptions[0].status, "canceled");
  for (const call of state.providerCalls) {
    assert.equal(call.url, "https://api.stripe.com/v1/subscriptions/sub_alice");
    assert.equal(call.method, "DELETE");
    assert.equal(call.body, "invoice_now=false&prorate=false");
  }
  assert.ok(
    state.calls.indexOf("finish") <
      state.calls.findIndex((call) =>
        call.startsWith('UPDATE "user" SET email'),
      ),
  );
});

test("cleanup retries when Stripe cancellation succeeded before the local update failed", async () => {
  const { service, state, env } = deletionFixture({
    failSubscriptionUpdate: true,
  });
  await assert.rejects(
    service.processAccountDeletion(env, "alice"),
    /Billing update failed/,
  );
  assert.equal(state.request.deletedAt, null);
  assert.equal(state.subscriptions[0].status, "active");
  assert.equal(state.remotelyCanceled, true);
  await service.processAccountDeletion(env, "alice");
  assert.ok(state.request.deletedAt);
  assert.equal(state.subscriptions[0].status, "canceled");
  assert.equal(
    state.providerCalls.filter((call) => call.method === "GET").length,
    1,
  );
});

test("confirmation delivery retries without deleting data again", async () => {
  const { service, state, env } = deletionFixture({ failEmail: true });
  await assert.rejects(
    service.processAccountDeletion(env, "alice"),
    /confirmation/,
  );
  assert.equal(state.anonymized, true);
  assert.ok(state.request.deletedAt);
  const wipes = state.calls.filter((call) => call === "workspace").length;
  state.emailFails = false;
  await service.processAccountDeletion(env, "alice");
  assert.equal(
    state.calls.filter((call) => call === "workspace").length,
    wipes,
  );
  assert.ok(state.request.deletionNotifiedAt);
  assert.equal(state.request.deletionEmail, "alice@example.com");
});

test("concurrent cleanup workers claim a deletion only once", async () => {
  const { service, state, env } = deletionFixture();
  await Promise.all([
    service.processAccountDeletion(env, "alice"),
    service.processAccountDeletion(env, "alice"),
  ]);
  assert.equal(state.calls.filter((call) => call === "pause").length, 1);
  assert.equal(state.calls.filter((call) => call === "email").length, 1);
});

test("sandbox cleanup discards deleted workspaces and removes snapshots created during shutdown", async () => {
  const original = crypto.randomUUID();
  const latest = crypto.randomUUID();
  const { service, state, env } = deletionFixture({
    sandboxes: [
      { sandboxKey: "sandbox", backupJson: JSON.stringify({ id: original }) },
    ],
    latestBackupJson: JSON.stringify({ id: latest }),
  });
  await service.processAccountDeletion(env, "alice");
  assert.ok(state.calls.includes("discard-sandbox"));
  assert.deepEqual(
    state.removedBackups.sort(),
    [original, latest]
      .flatMap((id) => [`backups/${id}.tar.zst`, `backups/${id}.meta.json`])
      .sort(),
  );
});

test("confirmation delivery stops retrying after seven days and keeps the address", async () => {
  const { service, state, env } = deletionFixture({ failEmail: true });
  state.request.deletedAt = new Date(Date.now() - 8 * 86_400_000);
  await service.processAccountDeletion(env, "alice");
  assert.equal(state.request.deletionEmail, "alice@example.com");
  assert.equal(state.request.deletionNotifiedAt, undefined);
  assert.equal(state.calls.includes("email"), false);
  assert.equal(state.calls.includes("workspace"), false);
});

function routeFixture({ comment = null, allowedSpaceIds = ["alice"] } = {}) {
  const writes = [];
  const reads = [];
  let deletionRequests = 0;
  const tenantQuery = {
    innerJoin: () => tenantQuery,
    where: () => tenantQuery,
    limit: async () => (comment ? [comment] : []),
  };
  const globalQuery = {
    where: () => globalQuery,
    then: (done) => Promise.resolve([{ count: 0 }]).then(done),
  };
  const { privacyRouter } = load("cloud/src/routes/privacy.ts", {
    "@liaoran/shared": {
      ...shared,
      ACTIVE_AGENT_TASK_STATUSES: ["running"],
      DAY_MS: 86_400_000,
      ACCOUNT_DELETION_GRACE_DAYS: 30,
    },
    agents: {},
    "drizzle-orm": { ...operators, gte: () => null, sql: () => null },
    "../db": {
      getTenantDb: async (spaceId) => {
        reads.push(spaceId);
        return { select: () => ({ from: () => tenantQuery }) };
      },
      createGlobalDb: () => ({
        select: () => ({ from: () => globalQuery }),
        insert: () => ({ values: async (row) => writes.push(row) }),
      }),
    },
    "../db/schema/global": { contentReports: {} },
    "../db/schema/tenant": { comments: {}, agents: {}, agentTasks: {} },
    "../services/account-deletion": {
      requestAccountDeletion: async () => {
        deletionRequests++;
      },
      processAccountDeletion: async () => {},
    },
    "../lib/with-auth": {
      withAuthedUser: async (c, run) => {
        try {
          return await run({ id: "alice" });
        } catch (error) {
          if (error.status) return c.json({ error: error.message }, error.status);
          throw error;
        }
      },
    },
    "../lib/tenant-context": {
      tenantContextForUser: async (_, user, tenantId) => {
        if (!allowedSpaceIds.includes(tenantId))
          throw Object.assign(new Error("Space access denied"), { status: 403 });
        return { actorUserId: user.id, tenantId, role: "viewer" };
      },
      requestedTenantId: (request) => request.headers.get("X-Liaoran-Space"),
    },
    "../lib/backoffice/admin": {},
    "../lib/cors": cors(),
  });
  const request = (method, path, input, origin = "https://liaoran.com") =>
    privacyRouter.fetch(
      new Request(`https://liaoran.com${path}`, {
        method,
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify(input),
      }),
      {},
      { waitUntil: () => {} },
    );
  return {
    post: (...args) => request("POST", ...args),
    put: (...args) => request("PUT", ...args),
    writes,
    reads,
    deletionRequests: () => deletionRequests,
  };
}

function backofficeDeletionFixture({
  status = 200,
  conflict = false,
  failCleanup = false,
} = {}) {
  const effects = [];
  const background = [];
  const audits = [];
  class BackofficeHttpError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }
  const { backofficeRouter } = load("cloud/src/routes/backoffice.ts", {
    "@liaoran/shared": { BackofficeDeleteAccountRequestSchema },
    "../db": {},
    "../db/schema/global": {},
    "../agent/sandbox/provision": {},
    "../agent/sandbox/registry": {},
    "../lib/backoffice/admin": {
      BackofficeHttpError,
      requireBackofficeAdmin: async () => {
        if (status !== 200) throw new BackofficeHttpError(status, "Forbidden");
        return { userId: "admin" };
      },
    },
    "../lib/backoffice/service": {},
    "../lib/backoffice/schedules": {},
    "../lib/log": {
      log: {
        info: (_, __, audit) => audits.push(audit),
        error: () => effects.push("retry"),
      },
    },
    "../services/onboarding": {},
    "../services/user-language-preference": {},
    "../services/account-deletion": {
      expediteAccountDeletion: async (_, userId) => {
        if (conflict) throw new BackofficeHttpError(409, "No pending deletion");
        effects.push(`expedite:${userId}`);
      },
      processAccountDeletion: async (_, userId) => {
        effects.push(`process:${userId}`);
        if (failCleanup) throw new Error("Cleanup failed");
      },
    },
    "../lib/cors": cors(),
  });
  return {
    effects,
    background,
    audits,
    post: (body, origin = "https://liaoran.com") =>
      backofficeRouter.fetch(
        new Request("https://liaoran.com/users/alice/deletion", {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: origin },
          body: JSON.stringify(body),
        }),
        {},
        { waitUntil: (promise) => background.push(promise) },
      ),
  };
}

test("early deletion requires admin permission, trusted origin and explicit confirmation", async () => {
  for (const status of [401, 403]) {
    const fixture = backofficeDeletionFixture({ status });
    assert.equal(
      (await fixture.post({ confirmation: "DELETE" })).status,
      status,
    );
    assert.deepEqual(fixture.effects, []);
  }
  const fixture = backofficeDeletionFixture();
  assert.equal(
    (
      await fixture.post(
        { confirmation: "DELETE" },
        "https://untrusted.example",
      )
    ).status,
    403,
  );
  for (const body of [
    {},
    { confirmation: "delete" },
    { confirmation: "DELETE", userId: "bob" },
  ])
    assert.equal((await fixture.post(body)).status, 422);
  assert.deepEqual(fixture.effects, []);
  assert.equal(fixture.background.length, 0);
});

test("early deletion starts background cleanup immediately and records the actor", async () => {
  const fixture = backofficeDeletionFixture();
  const response = await fixture.post({ confirmation: "DELETE" });
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { accepted: true });
  assert.equal(fixture.background.length, 1);
  await Promise.all(fixture.background);
  assert.deepEqual(fixture.effects, ["expedite:alice", "process:alice"]);
  assert.deepEqual(fixture.audits, [{ actorId: "admin", userId: "alice" }]);
  const conflict = backofficeDeletionFixture({ conflict: true });
  assert.equal((await conflict.post({ confirmation: "DELETE" })).status, 409);
  assert.deepEqual(conflict.effects, []);
  assert.equal(conflict.background.length, 0);
  const failed = backofficeDeletionFixture({ failCleanup: true });
  assert.equal((await failed.post({ confirmation: "DELETE" })).status, 202);
  await Promise.all(failed.background);
  assert.ok(failed.effects.includes("retry"));
});

test("account settings do not expose an AI enable or disable endpoint", async () => {
  const fixture = routeFixture();
  for (const accepted of [true, false])
    assert.equal((await fixture.put("/ai-consent", { accepted })).status, 404);
});

test("deletion endpoints reject cross-origin requests and missing confirmation before effects", async () => {
  const fixture = routeFixture();
  assert.equal(
    (
      await fixture.post(
        "/deletion",
        { confirmation: "DELETE" },
        "https://untrusted.example",
      )
    ).status,
    403,
  );
  assert.equal((await fixture.post("/deletion", {})).status, 400);
  assert.equal(fixture.deletionRequests(), 0);
  assert.equal(
    (await fixture.post("/deletion", { confirmation: "DELETE" })).status,
    202,
  );
  assert.equal(fixture.deletionRequests(), 1);
});

test("report endpoints reject unavailable targets and preserve the server's AI comment", async () => {
  const commentId = "570ce623-63da-4144-938f-4cce04cc27aa";
  const missing = routeFixture();
  assert.equal(
    (await missing.post("/reports", { commentId, reason: "harmful" })).status,
    404,
  );
  assert.equal(missing.writes.length, 0);
  const owned = routeFixture({
    comment: { text: "actual AI reply", agentTaskId: null },
  });
  assert.equal(
    (
      await owned.post("/reports", {
        commentId,
        reason: "harmful",
        content: "spoofed client content",
      })
    ).status,
    201,
  );
  assert.equal(owned.writes[0].content, "actual AI reply");
  assert.equal(owned.writes[0].userId, "alice");
});

test("viewers report organization content as themselves and revoked members cannot read it", async () => {
  const input = {
    spaceId: "org_team",
    commentId: "570ce623-63da-4144-938f-4cce04cc27aa",
    reason: "harmful",
  };
  const fixture = routeFixture({
    comment: { text: "organization AI reply", agentTaskId: null },
    allowedSpaceIds: ["alice", "org_team"],
  });
  assert.equal((await fixture.post("/reports", input)).status, 201);
  assert.deepEqual(fixture.reads, ["org_team"]);
  assert.equal(fixture.writes[0].userId, "alice");
  assert.equal(fixture.writes[0].content, "organization AI reply");
  const revoked = routeFixture();
  assert.equal((await revoked.post("/reports", input)).status, 403);
  assert.deepEqual(revoked.reads, []);
  assert.deepEqual(revoked.writes, []);
});
