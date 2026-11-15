import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import ts from "typescript";
import { migratePostgres } from "../lib/postgres-migrations.mjs";
import { createTestDatabase } from "../lib/postgres-test-database.mjs";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../../..", import.meta.url));
function load(
  file,
  dependencies = {},
  fetcher = () => {
    throw new Error("Unexpected external request");
  },
) {
  const output = ts.transpileModule(readFileSync(resolve(root, file), "utf8"), {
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

test("privacy migration, consent and account deletion preserve tenant isolation", async (t) => {
  const fixture = await createTestDatabase();
  try {
    await migratePostgres({ connectionString: fixture.connectionString });
    const binding = { connectionString: fixture.connectionString };
    const { PostgresStore } = load("cloud/src/db/postgres.ts", {
      "../lib/sql-log": {
        tracePostgresQuery: (_, __, ___, ____, execute) => execute(),
      },
    });
    const global = load("cloud/src/db/schema/global.ts");
    const tenant = load("cloud/src/db/schema/tenant.ts");
    const shared = load("../packages/shared/src/privacy.ts");
    const { drizzle } = require("drizzle-orm/pg-proxy");
    function database(store, schema) {
      return drizzle(
        async (sql, params, method) => ({
          rows:
            method === "execute"
              ? await store.sql.exec(sql, ...params)
              : await store.sql.raw(sql, params),
        }),
        { schema },
      );
    }
    const globalStore = new PostgresStore(binding);
    const createGlobalDb = () => database(globalStore, global);
    const getTenantDb = async (userId, _env, options = {}) =>
      database(new PostgresStore(binding, userId, options), tenant);
    const accountState = load("cloud/src/lib/account-state.ts", {
      "@liaoran/shared": shared,
      "../db/postgres": { PostgresStore },
    });
    const consent = load("cloud/src/services/ai-consent.ts", {
      "@liaoran/shared": shared,
      "../lib/billing/config": {
        envString: (env, name) => env?.[name]?.trim() || null,
      },
      "../db/postgres": { PostgresStore },
      "../lib/account-state": accountState,
    });
    const backoffice = load("cloud/src/lib/backoffice/service.ts", {
      "../../db": { createGlobalDb },
      "../../db/postgres": { PostgresStore },
      "../../db/schema/global": global,
      "../billing/entitlements": {},
      "../billing/subscriptions": {
        selectActivePaidSubscriptionSummaries: () => [],
        selectBillingSubscriptionSummary: () => null,
      },
      "./admin": {
        BackofficeHttpError: class extends Error {},
      },
      "./entitlements": {
        resolveBackofficeEffectiveEntitlement: async ({ now }) => ({
          effectivePlan: "free",
          effectiveSource: "subscription",
          baselinePlan: "free",
          planOverride: null,
          currentPeriodStart: now.toISOString(),
          currentPeriodEnd: new Date(now.getTime() + 86_400_000).toISOString(),
          quotaOverride: null,
          quotas: {
            aiCredits: 0,
            workspaceBytes: 0,
            maxFileBytes: 0,
            agentAutoRunsPerDay: 0,
          },
          activeSubscriptions: [],
        }),
      },
    });
    const { createAuth, DEV_VERIFICATION_OTP } = load(
      "cloud/src/lib/auth-server.ts",
      {
        "./account-state": accountState,
        "@liaoran/shared": {
          INTERNAL_AUTH_EMAIL_DOMAIN: "identity.invalid",
          PRIVACY_POLICY_VERSION: shared.PRIVACY_POLICY_VERSION,
        },
        "@liaoran/shared/locales": { getPreferredLocale: () => "en" },
        "../db": { createGlobalDb },
        "../db/schema/global": global,
        "./agent-language": {},
        "./auth-emails": {},
        "./auth-rate-limit": { OTP_SEND_PATHS: new Set() },
        "./backoffice/admin": {
          assertBetterAuthNewSessionIsEnabled: async () => {},
        },
        "./base64url": {},
        "./email": {},
        "./log": { log: { info: () => {} } },
        "./origin": load("cloud/src/lib/origin.ts"),
        "../services/ai-consent": consent,
      },
    );
    const auth = await createAuth({
      HYPERDRIVE: binding,
      IS_DEV: "1",
      BETTER_AUTH_URL: "http://auth.test",
      BETTER_AUTH_SECRET: "test-secret-with-at-least-thirty-two-characters",
    });
    const send = (path, body) =>
      auth.handler(
        new Request(`http://auth.test/api/auth${path}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://auth.test",
          },
          body: JSON.stringify(body),
        }),
      );
    await t.test(
      "real email signup records agreement before granting AI access",
      async () => {
        const email = "registration@example.com";
        assert.equal(
          (
            await send("/email-otp/send-verification-otp", {
              email,
              type: "sign-in",
            })
          ).status,
          200,
        );
        const input = { email, otp: DEV_VERIFICATION_OTP };
        assert.equal((await send("/sign-in/email-otp", input)).status, 400);
        assert.equal(
          (
            await globalStore.sql.exec(
              'SELECT id FROM "user" WHERE email = $1',
              email,
            )
          ).length,
          0,
        );
        const response = await send("/sign-in/email-otp", {
          ...input,
          agreementVersion: shared.PRIVACY_POLICY_VERSION,
          kind: "organization",
          ownerUserId: "untrusted-owner",
        });
        assert.equal(response.status, 200);
        const session = await response.json();
        const [identity] = await globalStore.sql.exec(
          `SELECT kind, owner_user_id FROM "user" WHERE id = $1`,
          session.user.id,
        );
        assert.deepEqual(identity, { kind: "person", owner_user_id: null });
        await consent.assertAiConsent(binding, session.user.id);
        const preferences = new PostgresStore(binding, session.user.id);
        const before = (
          await preferences.sql.exec(
            `SELECT value FROM user_preferences WHERE key = $1`,
            "account:agreement",
          )
        )[0].value;
        await auth.api.getSession({
          headers: new Headers({ Authorization: `Bearer ${session.token}` }),
        });
        assert.equal(
          (
            await preferences.sql.exec(
              `SELECT value FROM user_preferences WHERE key = $1`,
              "account:agreement",
            )
          )[0].value,
          before,
        );
      },
    );
    await t.test("the unused authentication profile endpoint cannot bypass display-name validation or fanout", async () => {
      const [person] = await globalStore.sql.exec(`SELECT id, name FROM "user" WHERE email = 'registration@example.com'`);
      const [session] = await globalStore.sql.exec(`SELECT token FROM session WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, person.id);
      const organizationId = crypto.randomUUID();
      await globalStore.sql.exec(
        `INSERT INTO "user" (id, kind, email, name, owner_user_id, created_at, updated_at)
         VALUES ($1, 'organization', NULL, 'Profile guard team', $2, now(), now())`,
        organizationId, person.id,
      );
      await globalStore.sql.exec(`INSERT INTO organization_members (organization_id, user_id, role, created_at) VALUES ($1, $2, 'editor', now())`, organizationId, person.id);
      for (const tenantId of [person.id, organizationId])
        await new PostgresStore(binding, tenantId).sql.exec(`INSERT INTO agents (id, name, bot_config) VALUES ($1, $2, NULL)`, person.id, person.name);
      for (const suffix of ["", "/", "?source=direct"]) {
        const response = await auth.handler(new Request(`http://auth.test/api/auth/update-user${suffix}`, {
          method: "POST", headers: { Authorization: `Bearer ${session.token}`, "Content-Type": "application/json", Origin: "http://auth.test" },
          body: JSON.stringify({ name: "Bypass\nname" }),
        }));
        assert.equal(response.status, 404);
      }
      assert.equal((await accountState.getAvailableAccount(binding, person.id)).name, person.name);
      for (const tenantId of [person.id, organizationId]) {
        const [agent] = await new PostgresStore(binding, tenantId).sql.exec(`SELECT name FROM agents WHERE id = $1`, person.id);
        assert.equal(agent.name, person.name);
      }
      const current = await auth.api.getSession({ headers: new Headers({ Authorization: `Bearer ${session.token}` }) });
      assert.equal(current.user.name, person.name);
    });
    await t.test(
      "sign-in cannot restore a deletion that is claimed or completed",
      async () => {
        const email = "privacy-blocked@example.com";
        await globalStore.sql.exec(
          `INSERT INTO "user" (id, email, name, created_at, updated_at) VALUES ('privacy-blocked', $1, 'Blocked', now(), now())`,
          email,
        );
        for (const completed of [false, true]) {
          await globalStore.sql.exec(
            `UPDATE "user" SET deletion_requested_at = now(), deletion_purge_after = now() + interval '30 days',
             deletion_processing_at = CASE WHEN $1 THEN NULL ELSE now() END, deleted_at = CASE WHEN $1 THEN now() ELSE NULL END
             WHERE id = 'privacy-blocked'`,
            completed,
          );
          assert.equal(
            (
              await send("/email-otp/send-verification-otp", {
                email,
                type: "sign-in",
              })
            ).status,
            200,
          );
          const response = await send("/sign-in/email-otp", {
            email,
            otp: DEV_VERIFICATION_OTP,
            agreementVersion: shared.PRIVACY_POLICY_VERSION,
          });
          assert.equal(response.status, 401);
          assert.equal((await response.json()).code, "ACCOUNT_UNAVAILABLE");
          assert.equal(
            (
              await globalStore.sql.exec(
                `SELECT id FROM session WHERE user_id = 'privacy-blocked'`,
              )
            ).length,
            0,
          );
          assert.equal(
            (
              await globalStore.sql.exec(
                `SELECT id FROM "user" WHERE id = 'privacy-blocked' AND deletion_requested_at IS NOT NULL`,
              )
            ).length,
            1,
          );
        }
      },
    );
    await t.test(
      "organizations remain tenants without becoming authentication principals",
      async () => {
        const [owner] = await globalStore.sql.exec(
          `SELECT id FROM "user" WHERE email = 'registration@example.com'`,
        );
        const organizationId = "auth-boundary-organization";
        await globalStore.sql.exec(
          `INSERT INTO "user" (id, kind, owner_user_id, name, email, created_at, updated_at) VALUES ($1, 'organization', $2, 'Team', NULL, now(), now())`,
          organizationId,
          owner.id,
        );
        assert.equal(
          await accountState.isAccountAvailable(binding, organizationId),
          false,
        );
        assert.equal(
          await accountState.isTenantAvailable(binding, organizationId),
          true,
        );
        assert.equal(
          await accountState.reactivateAccount(binding, organizationId),
          false,
        );
        const context = await auth.$context;
        assert.equal(
          await context.adapter.findOne({
            model: "user",
            where: [{ field: "id", value: organizationId }],
            select: ["id"],
          }),
          null,
        );
        assert.equal(
          await context.adapter.findOne({
            model: "user",
            where: [{ field: "id", value: organizationId, connector: "OR" }],
            select: ["id"],
          }),
          null,
        );
        assert.equal(
          (
            await context.adapter.findOne({
              model: "user",
              where: [{ field: "id", value: owner.id, connector: "OR" }],
              select: ["id"],
            })
          ).id,
          owner.id,
        );
        assert.deepEqual(
          await context.adapter.findMany({
            model: "user",
            where: [{ field: "id", value: organizationId, connector: "OR" }],
            select: ["id"],
          }),
          [],
        );
        await assert.rejects(
          () => context.internalAdapter.createSession(organizationId),
          /Account is unavailable/,
        );
        const forbiddenToken = "forbidden-organization-session";
        await globalStore.sql.exec(
          `INSERT INTO session (id, user_id, token, expires_at, created_at, updated_at) VALUES ($1, $2, $3, now() + interval '1 day', now() - interval '2 days', now() - interval '2 days')`,
          "forbidden-org-session",
          organizationId,
          forbiddenToken,
        );
        assert.equal(
          await auth.api.getSession({
            headers: new Headers({ Authorization: `Bearer ${forbiddenToken}` }),
          }),
          null,
        );
        const [stored] = await globalStore.sql.exec(
          `SELECT updated_at FROM session WHERE id = 'forbidden-org-session'`,
        );
        assert.ok(
          new Date(stored.updated_at).getTime() < Date.now() - 86_400_000,
        );
        const accessTokens = load("cloud/src/lib/access-token.ts", {
          "./base64url": load("cloud/src/lib/base64url.ts"),
          "./hmac-key": load("cloud/src/lib/hmac-key.ts"),
        });
        const tokenEnv = {
          HYPERDRIVE: binding,
          BETTER_AUTH_SECRET: "test-organization-access-token-secret",
        };
        const organizationToken = await accessTokens.signAccessToken(tokenEnv, {
          userId: organizationId,
          sessionId: "forbidden-org-session",
        });
        const apiAuth = load("cloud/src/lib/auth.ts", {
          "./account-state": accountState,
          "./access-token": accessTokens,
        });
        await assert.rejects(
          () =>
            apiAuth.resolveAuth(
              tokenEnv,
              new Headers({ authorization: `Bearer ${organizationToken}` }),
            ),
          (error) => error.status === 401,
        );
        const { authRouter } = load("cloud/src/routes/auth.ts", {
          "../lib/access-token": accessTokens,
          "../lib/auth-server": {
            createAuth: async () => auth,
            MOBILE_WEB_ORIGIN: "https://m.liaoran.com",
            SOCIAL_AUTH_PROVIDERS: [],
          },
          "../lib/backoffice/admin": {
            parseAdminEmailAllowlist: () => new Set(),
          },
          "@liaoran/shared/locales": {},
          "../db": {},
          "../lib/provision": {
            ensureLoginProvisioned: async () => {
              throw new Error(
                "An organization must never be login-provisioned",
              );
            },
          },
          "../lib/user-activity": {},
          "../services/user-language-preference": {},
          "../services/user-timezone-preference": {},
          "../services/ai-consent": consent,
        });
        const organizationHeaders = {
          authorization: `Bearer ${forbiddenToken}`,
        };
        const execution = { waitUntil() {}, passThroughOnException() {} };
        assert.equal(
          (
            await authRouter.request(
              "http://auth.test/api/auth/access-token",
              { method: "POST", headers: organizationHeaders },
              { ...tokenEnv, IS_DEV: "1" },
              execution,
            )
          ).status,
          401,
        );
        assert.equal(
          (
            await authRouter.request(
              "http://auth.test/oauth/finish?callbackURL=liaoran://auth/callback",
              { headers: organizationHeaders },
              { ...tokenEnv, IS_DEV: "1" },
              execution,
            )
          ).status,
          401,
        );
        const detail = await backoffice.getBackofficeUserDetail({
          postgres: binding,
          env: {},
          userId: organizationId,
        });
        assert.equal(detail.user.kind, "organization");
        assert.equal(detail.user.email, null);
        assert.equal(detail.user.ownerUserId, owner.id);
        await globalStore.sql.exec(
          `UPDATE "user" SET deletion_requested_at = now(), deletion_purge_after = now() WHERE id = $1`,
          organizationId,
        );
        assert.equal(
          await accountState.isTenantAvailable(binding, organizationId),
          false,
        );
        assert.equal(
          await accountState.reactivateAccount(binding, organizationId),
          false,
        );
        const pending = await backoffice.getBackofficeUserDetail({
          postgres: binding,
          env: {},
          userId: organizationId,
        });
        assert.ok(pending.user.deletion.requestedAt);
        assert.equal(pending.user.deletion.completedAt, null);
      },
    );
    for (const userId of ["privacy-alice", "privacy-bob"]) {
      await globalStore.sql.exec(
        `INSERT INTO "user" (id, email, name, created_at, updated_at) VALUES ($1, $2, $1, now(), now())`,
        userId,
        `${userId}@example.com`,
      );
      await new PostgresStore(binding, userId).sql.exec(
        `INSERT INTO tasks(id, title) VALUES ($1, $2)`,
        crypto.randomUUID(),
        `${userId}'s private task`,
      );
    }
    await t.test(
      "registration agreement is persisted per authenticated user",
      async () => {
        await assert.rejects(
          consent.assertAiConsent(binding, "privacy-alice"),
          { name: "AiConsentRequiredError" },
        );
        await consent.acceptRegistrationAgreement(
          binding,
          "privacy-alice",
          shared.PRIVACY_POLICY_VERSION,
        );
        await consent.assertAiConsent(binding, "privacy-alice");
        const [preference] = await new PostgresStore(
          binding,
          "privacy-alice",
        ).sql.exec(
          `SELECT value FROM user_preferences WHERE key = $1`,
          "account:agreement",
        );
        const saved = JSON.parse(preference.value);
        assert.equal(saved.version, shared.PRIVACY_POLICY_VERSION);
        assert.ok(Number.isFinite(Date.parse(saved.acceptedAt)));
        assert.equal(
          (
            await globalStore.sql.exec(
              `SELECT to_regclass('public.ai_consents') AS name`,
            )
          )[0].name,
          null,
        );

        await assert.rejects(consent.assertAiConsent(binding, "privacy-bob"), {
          name: "AiConsentRequiredError",
        });
      },
    );
    const retainedTables = [
      "credit_wallets",
      "credit_topups",
      "credit_transactions",
      "usage_periods",
      "ai_usage_costs",
    ];
    const readTenantRows = (userId, table) =>
      globalStore.transaction(async () => {
        await globalStore.sql.exec(
          `SELECT set_config('app.tenant_key', $1, true)`,
          userId,
        );
        return Array.from(
          await globalStore.sql.exec(`SELECT * FROM "${table}"`),
        ).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
      });
    const aliceStore = new PostgresStore(binding, "privacy-alice");
    await aliceStore.transaction(async () => {
      for (const statement of [
        `INSERT INTO credit_wallets(balance, granted, used) VALUES (12, 20, 8)`,
        `INSERT INTO credit_topups(id, amount_cents, checkout_session_id, payment_intent_id, status, applied_cents, paid_at) VALUES ('privacy-topup', 1000, 'cs_privacy', 'pi_privacy', 'paid', 1000, '2026-01-01T00:00:00.000Z')`,
        `INSERT INTO usage_periods(id, period_start, period_end, ai_credits_used) VALUES ('privacy-period', '2026-01-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z', 8)`,
        `INSERT INTO credit_transactions(id, topup_id, kind, amount, balance) VALUES ('privacy-purchase', 'privacy-topup', 'purchase', 20, 20)`,
        `INSERT INTO credit_transactions(id, period_id, kind, amount, balance) VALUES ('privacy-spend', 'privacy-period', 'usage', -8, 12)`,
        `INSERT INTO ai_usage_costs(id, provider, model, cost_usd, pricing) VALUES ('privacy-cost', 'cloudflare', 'sandbox', 0.25, '{"kind":"sandbox"}')`,
        `INSERT INTO ai_decisions(id, task_id, trigger_at, input_hash, rules_version, provider, model, reason, debug) VALUES ('private-decision', 'private-task', '2026-01-01T00:00:00.000Z', 'private-hash', 'v1', 'cloudflare', 'test', 'private task context', '{"prompt":"private conversation"}')`,
        `INSERT INTO user_preferences(key, value) VALUES ('language', 'private preference')`,
      ])
        await aliceStore.sql.exec(statement);
    });
    await globalStore.sql.exec(
      `UPDATE "user" SET name = 'Private name', image = 'https://example.com/private-avatar', do_id = 'private-do-id', email_verified = true WHERE id = 'privacy-alice'`,
    );
    await globalStore.sql.exec(
      `INSERT INTO account(id, user_id, account_id, provider_id, access_token, created_at, updated_at) VALUES ('privacy-google', 'privacy-alice', 'private-google-id', 'google', 'private-token', now(), now())`,
    );
    await globalStore.sql.exec(
      `INSERT INTO billing_subscriptions(id, user_id, provider, provider_customer_id, provider_subscription_id, plan, status, current_period_start, current_period_end, environment, created_at, updated_at) VALUES ('privacy-subscription', 'privacy-alice', 'revenuecat', 'privacy-alice', 'privacy-store-subscription', 'pro', 'active', now(), now() + interval '1 month', 'production', now(), now())`,
    );
    await globalStore.sql.exec(
      `INSERT INTO user_entitlements(user_id, plan, current_period_start, current_period_end, created_at, updated_at) VALUES ('privacy-alice', 'pro', now(), now() + interval '1 month', now(), now())`,
    );
    await globalStore.sql.exec(
      `INSERT INTO billing_provider_events(provider, event_id, event_type, processed_at, created_at) VALUES ('revenuecat', 'privacy-payment', 'INITIAL_PURCHASE', now(), now())`,
    );
    await globalStore.sql.exec(
      `INSERT INTO content_reports(id, user_id, reason, details, content, created_at) VALUES ('privacy-report', 'privacy-alice', 'harmful', 'private report', 'private conversation', now())`,
    );
    await globalStore.sql.exec(
      `INSERT INTO billing_subscriptions(id, user_id, provider, provider_customer_id, provider_subscription_id, plan, status, current_period_start, current_period_end, environment, created_at, updated_at) VALUES ('privacy-stripe', 'privacy-alice', 'stripe', 'cus_privacy', 'sub_privacy', 'pro', 'active', now(), now() + interval '1 month', 'production', now(), now())`,
    );
    const financialBefore = new Map();
    for (const table of retainedTables)
      financialBefore.set(table, await readTenantRows("privacy-alice", table));
    const subscriptionBefore = await globalStore.sql.exec(
      `SELECT * FROM billing_subscriptions WHERE user_id = 'privacy-alice'`,
    );
    const entitlementBefore = await globalStore.sql.exec(
      `SELECT * FROM user_entitlements WHERE user_id = 'privacy-alice'`,
    );
    const eventBefore = await globalStore.sql.exec(
      `SELECT * FROM billing_provider_events WHERE event_id = 'privacy-payment'`,
    );
    const effects = [];
    const providerCalls = [];
    const userData = {
      pauseForAccountDeletion: async (id) => effects.push(`pause:${id}`),
      finishAccountDeletion: async (id) => effects.push(`finish:${id}`),
    };
    const service = load(
      "cloud/src/services/account-deletion.ts",
      {
        "@liaoran/shared": {
          INTERNAL_AUTH_EMAIL_DOMAIN: "identity.invalid",
          ACCOUNT_DELETION_GRACE_DAYS: 30,
        },
        agents: {
          getAgentByName: async () => ({
            purgeForAccountDeletion: async () => effects.push("workspace"),
            abort: async () => effects.push("abort"),
            gcDestroy: async () => effects.push("destroy"),
          }),
        },
        "../db": { createGlobalDb, getTenantDb },
        "../db/postgres": { PostgresStore },
        "../db/schema/global": global,
        "../db/schema/tenant": tenant,
        "../agent/sandbox/registry": { listSandboxes: async () => [] },
        "../agent/sandbox/backups": load("cloud/src/agent/sandbox/backups.ts", {
          "./staging.ts": {},
        }),
        "../agent/sandbox/provision": {},
        "../lib/auth-server": {},
        "../lib/base64url": {},
        "../lib/billing/config": { envString: () => undefined },
        "./ai-consent": consent,
        "./organization": { processOrganizationDeletion: async () => {} },
        "../lib/log": { log: { error: () => {} } },
        "../lib/email": {
          sendEmail: async (_, { to }) => {
            const [request] = await globalStore.sql.exec(
              `SELECT id AS user_id FROM "user" WHERE deletion_email = $1`,
              to,
            );
            const [account] = await globalStore.sql.exec(
              'SELECT email, name FROM "user" WHERE id = $1',
              request.user_id,
            );
            assert.equal(
              account.email,
              `deleted-${request.user_id}@identity.invalid`,
            );
            assert.equal(account.name, "");
            effects.push("confirmation");
            return true;
          },
        },
      },
      async (url, options) => {
        providerCalls.push({
          url,
          method: options.method,
          body: options.body.toString(),
        });
        return new Response("", { status: 200 });
      },
    );
    const env = {
      HYPERDRIVE: binding,
      REVENUECAT_SECRET_API_KEY: "test-secret",
      STRIPE_SECRET_KEY: "sk_test_secret",
      UserData: { getByName: () => userData },
    };
    await t.test(
      "requesting deletion immediately revokes sessions and push registrations",
      async () => {
        await globalStore.sql.exec(
          `INSERT INTO session(id, user_id, token, expires_at, created_at, updated_at) VALUES ('privacy-session', 'privacy-alice', 'privacy-token', now() + interval '1 day', now(), now())`,
        );
        await globalStore.sql.exec(
          `INSERT INTO push_installations(id, device_id, owner_user_id, token, platform, claim_id, last_seen_at, created_at, updated_at) VALUES ('privacy-push', 'privacy-device', 'privacy-alice', 'ExponentPushToken[privacy]', 'ios', 'privacy-claim', now(), now(), now())`,
        );
        await service.requestAccountDeletion(env, "privacy-alice");
        await assert.rejects(
          accountState.assertAccountAvailable(binding, "privacy-alice"),
          (error) => error.status === 401,
        );
        await accountState.assertAccountAvailable(binding, "privacy-bob");
        assert.equal(
          (
            await globalStore.sql.exec(
              `SELECT id FROM session WHERE user_id = 'privacy-alice'`,
            )
          ).length,
          0,
        );
        assert.ok(
          (
            await globalStore.sql.exec(
              `SELECT revoked_at FROM push_installations WHERE owner_user_id = 'privacy-alice'`,
            )
          )[0].revoked_at,
        );
      },
    );
    await t.test(
      "deletion waits for the grace period and signing in cancels it",
      async () => {
        const aliceExists = async () =>
          (
            await globalStore.sql.exec(
              `SELECT id FROM "user" WHERE id = 'privacy-alice'`,
            )
          ).length === 1;
        await service.processAccountDeletion(env, "privacy-alice");
        assert.ok(await aliceExists());
        assert.equal(effects.length, 0);
        const email = "privacy-alice@example.com";
        assert.equal(
          (
            await send("/email-otp/send-verification-otp", {
              email,
              type: "sign-in",
            })
          ).status,
          200,
        );
        const input = {
          email,
          otp: DEV_VERIFICATION_OTP,
          agreementVersion: shared.PRIVACY_POLICY_VERSION,
        };
        assert.equal(
          (await send("/sign-in/email-otp", { ...input, otp: "123456" }))
            .status,
          400,
        );
        await assert.rejects(
          accountState.assertAccountAvailable(binding, "privacy-alice"),
          (error) => error.status === 401,
        );
        const response = await send("/sign-in/email-otp", input);
        assert.equal(response.status, 200);
        const session = await response.json();
        assert.equal(session.user.id, "privacy-alice");
        assert.equal(
          (
            await auth.api.getSession({
              headers: new Headers({
                Authorization: `Bearer ${session.token}`,
              }),
            })
          ).user.id,
          "privacy-alice",
        );
        await accountState.assertAccountAvailable(binding, "privacy-alice");
        assert.equal(
          (
            await backoffice.getBackofficeUserDetail({
              postgres: binding,
              env: {},
              userId: "privacy-alice",
            })
          ).user.deletion,
          null,
        );
        assert.equal(
          (await aliceStore.sql.exec(`SELECT id FROM tasks`)).length,
          1,
        );
        await service.requestAccountDeletion(env, "privacy-alice");
        await service.expediteAccountDeletion(env, "privacy-alice");
        assert.equal(
          await accountState.reactivateAccount(binding, "privacy-alice"),
          false,
        );
        await send("/email-otp/send-verification-otp", {
          email,
          type: "sign-in",
        });
        const expiredResponse = await send("/sign-in/email-otp", input);
        assert.equal(expiredResponse.status, 401);
        assert.equal(
          (await expiredResponse.json()).code,
          "ACCOUNT_UNAVAILABLE",
        );
        assert.equal(
          (
            await globalStore.sql.exec(
              `SELECT id FROM session WHERE user_id = 'privacy-alice'`,
            )
          ).length,
          0,
        );
        await assert.rejects(
          accountState.assertAccountAvailable(binding, "privacy-alice"),
          (error) => error.status === 401,
        );
        assert.ok(await aliceExists());
      },
    );
    await t.test(
      "purging Alice clears personal content without deleting financial history",
      async () => {
        const agreementBefore = (
          await readTenantRows("privacy-alice", "user_preferences")
        ).find((row) => row.key === "account:agreement");
        await service.processAccountDeletion(env, "privacy-alice");
        const [account] = await globalStore.sql.exec(
          'SELECT id, email, name, image, do_id, email_verified FROM "user" WHERE id = $1',
          "privacy-alice",
        );
        assert.deepEqual(
          { ...account },
          {
            id: "privacy-alice",
            email: "deleted-privacy-alice@identity.invalid",
            name: "",
            image: null,
            do_id: null,
            email_verified: false,
          },
        );
        await assert.rejects(
          accountState.assertAccountAvailable(binding, "privacy-alice"),
          (error) => error.status === 401,
        );
        await globalStore.transaction(async () => {
          await globalStore.sql.exec(
            `SELECT set_config('app.tenant_key', $1, true)`,
            "privacy-alice",
          );
          assert.equal(
            (await globalStore.sql.exec(`SELECT id FROM tasks`)).length,
            0,
          );
        });
        await assert.rejects(
          new PostgresStore(binding, "privacy-alice").sql.exec(
            `INSERT INTO tasks(id, title) VALUES ($1, 'late upload')`,
            crypto.randomUUID(),
          ),
          { name: "DeletedAccountError" },
        );
        assert.equal(
          (
            await new PostgresStore(binding, "privacy-bob").sql.exec(
              `SELECT id FROM tasks`,
            )
          ).length,
          1,
        );
        for (const table of retainedTables)
          assert.deepEqual(
            await readTenantRows("privacy-alice", table),
            financialBefore.get(table),
            table,
          );
        const subscriptionAfter = await globalStore.sql.exec(
          `SELECT * FROM billing_subscriptions WHERE user_id = 'privacy-alice'`,
        );
        assert.equal(subscriptionAfter.length, subscriptionBefore.length);
        for (const before of subscriptionBefore) {
          const after = subscriptionAfter.find((row) => row.id === before.id);
          assert.deepEqual(
            after,
            before.provider === "stripe"
              ? { ...before, status: "canceled", updated_at: after.updated_at }
              : before,
          );
        }
        assert.deepEqual(providerCalls, [
          {
            url: "https://api.stripe.com/v1/subscriptions/sub_privacy",
            method: "DELETE",
            body: "invoice_now=false&prorate=false",
          },
        ]);
        assert.deepEqual(
          await globalStore.sql.exec(
            `SELECT * FROM user_entitlements WHERE user_id = 'privacy-alice'`,
          ),
          entitlementBefore,
        );
        assert.deepEqual(
          await globalStore.sql.exec(
            `SELECT * FROM billing_provider_events WHERE event_id = 'privacy-payment'`,
          ),
          eventBefore,
        );
        const preferences = await readTenantRows(
          "privacy-alice",
          "user_preferences",
        );
        assert.deepEqual(preferences, [agreementBefore]);
        assert.equal(
          (await readTenantRows("privacy-alice", "ai_decisions")).length,
          0,
        );
        for (const [table, owner] of [
          ["account", "user_id"],
          ["session", "user_id"],
          ["push_installations", "owner_user_id"],
          ["content_reports", "user_id"],
        ])
          assert.equal(
            (
              await globalStore.sql.exec(
                `SELECT * FROM "${table}" WHERE ${owner} = 'privacy-alice'`,
              )
            ).length,
            0,
            table,
          );
        await globalStore.sql.exec(
          `INSERT INTO "user"(id, email, name, created_at, updated_at) VALUES ('privacy-returning', 'privacy-alice@example.com', 'Returning user', now(), now())`,
        );
        await accountState.assertAccountAvailable(binding, "privacy-returning");
        assert.equal(
          (await readTenantRows("privacy-returning", "credit_topups")).length,
          0,
        );
        await assert.rejects(
          new PostgresStore(binding, "privacy-alice").sql.exec(
            `SELECT * FROM credit_topups`,
          ),
          { name: "DeletedAccountError" },
        );
        const [request] = await globalStore.sql.exec(
          `SELECT deleted_at, deletion_email, deletion_notified_at, deletion_processing_at FROM "user" WHERE id = 'privacy-alice'`,
        );
        assert.ok(request.deleted_at);
        assert.ok(request.deletion_email);
        assert.ok(request.deletion_notified_at);
        assert.equal(request.deletion_processing_at, null);
        assert.deepEqual(effects, [
          "pause:privacy-alice",
          "workspace",
          "finish:privacy-alice",
          "confirmation",
        ]);
      },
    );
    await t.test(
      "accounts without financial records retain their registration email and deletion marker",
      async () => {
        await service.requestAccountDeletion(env, "privacy-bob");
        await globalStore.sql.exec(
          `UPDATE "user" SET deletion_purge_after = now() WHERE id = 'privacy-bob'`,
        );
        await service.processAccountDeletion(env, "privacy-bob");
        assert.deepEqual(
          await readTenantRows("privacy-bob", "user_preferences"),
          [],
        );
        const [deletion] = await globalStore.sql.exec(
          `SELECT deleted_at, deletion_email FROM "user" WHERE id = 'privacy-bob'`,
        );
        assert.ok(deletion.deleted_at);
        assert.equal(deletion.deletion_email, "privacy-bob@example.com");
        await assert.rejects(
          accountState.assertAccountAvailable(binding, "privacy-bob"),
          (error) => error.status === 401,
        );
        const [account] = await globalStore.sql.exec(
          `SELECT email FROM "user" WHERE id = 'privacy-bob'`,
        );
        assert.equal(account.email, "deleted-privacy-bob@identity.invalid");
      },
    );
    await t.test(
      "backoffice lists deletion states and can read completed accounts",
      async () => {
        await service.requestAccountDeletion(env, "privacy-returning");
        const { items } = await backoffice.listBackofficeUsers({
          postgres: binding,
          env: {},
          query: { limit: 50 },
        });
        for (const item of items) {
          const [deletion] = await globalStore.sql.exec(
            `SELECT deletion_requested_at AS requested_at, deletion_purge_after AS purge_after, deletion_processing_at AS processing_at, deleted_at AS completed_at FROM "user" WHERE id = $1`,
            item.user.id,
          );
          const expected = deletion.requested_at
            ? {
                requestedAt: new Date(deletion.requested_at).toISOString(),
                purgeAfter: new Date(deletion.purge_after).toISOString(),
                processingAt: deletion.processing_at
                  ? new Date(deletion.processing_at).toISOString()
                  : null,
                completedAt: deletion.completed_at
                  ? new Date(deletion.completed_at).toISOString()
                  : null,
              }
            : null;
          assert.deepEqual(item.user.deletion, expected);
          const detail = await backoffice.getBackofficeUserDetail({
            postgres: binding,
            env: {},
            userId: item.user.id,
          });
          assert.deepEqual(detail.user.deletion, expected);
        }
        const users = new Map(items.map((item) => [item.user.id, item.user]));
        assert.ok(users.get("privacy-alice").deletion.completedAt);
        assert.ok(users.get("privacy-bob").deletion.completedAt);
        assert.ok(users.get("privacy-returning").deletion.requestedAt);
        assert.equal(users.get("privacy-returning").deletion.completedAt, null);
        assert.ok(items.some((item) => item.user.deletion === null));
        await globalStore.sql.exec(
          `UPDATE "user" SET deletion_processing_at = now() WHERE id = 'privacy-returning'`,
        );
        const processing = await backoffice.getBackofficeUserDetail({
          postgres: binding,
          env: {},
          userId: "privacy-returning",
        });
        assert.ok(processing.user.deletion.processingAt);
        assert.equal(processing.user.deletion.completedAt, null);
        await assert.rejects(
          service.expediteAccountDeletion(env, "privacy-returning"),
          (error) => error.status === 409,
        );
      },
    );
    await t.test(
      "pending deletion people and organizations retain read access to DO diagnostics",
      async () => {
        for (const userId of [
          "privacy-returning",
          "auth-boundary-organization",
        ]) {
          await globalStore.sql.exec(
            `UPDATE "user" SET deletion_processing_at = NULL WHERE id = $1`,
            userId,
          );
          const runId = crypto.randomUUID();
          await new PostgresStore(binding, userId, {
            allowDeletedTenant: true,
          }).sql.exec(
            `INSERT INTO agent_tasks(id, agent_id, status) VALUES ($1, 'test-agent', 'running')`,
            runId,
          );
          const alarmAt = new Date(Date.now() + 60_000).toISOString();
          const diagnostics = load("cloud/src/lib/backoffice/schedules.ts", {
            "@liaoran/shared": load("../packages/shared/src/scheduling.ts"),
            "../../db": { createGlobalDb, getTenantDb },
            "../../db/schema/global": global,
            "../../db/schema/tenant": tenant,
            "../../scheduling/definitions": {
              agentScheduleCategory: () => "runtime",
            },
            "../log": { log: { warn: () => {} } },
            "./admin": {},
            agents: {
              getAgentByName: async (_, id) => {
                assert.equal(id, runId);
                return {
                  debugAlarmState: async () => ({
                    alarm: alarmAt,
                    schedules: [],
                  }),
                };
              },
            },
          });
          const state = await diagnostics.getBackofficeSchedules({
            env: {
              ...env,
              UserData: {
                idFromName: (id) => id,
                get: (id) => {
                  assert.equal(id, userId);
                  return {
                    getSchedulerState: async () => ({
                      alarmAt,
                      events: [],
                      error: null,
                    }),
                  };
                },
              },
            },
            userId,
            query: { scope: "active", limit: 10 },
          });
          assert.equal(state.user.alarmAt, alarmAt);
          assert.equal(state.user.error, null);
          assert.equal(state.agentRuns.error, null);
          assert.equal(state.agentRuns.items[0].id, runId);
          assert.equal(state.agentRuns.items[0].alarmAt, alarmAt);
          if (userId === "auth-boundary-organization")
            await assert.rejects(
              () => new PostgresStore(binding, userId).sql.exec("SELECT 1"),
              /deleted/,
            );
        }
      },
    );
    await t.test(
      "early deletion rejects missing, active and completed accounts",
      async () => {
        const [active] = await globalStore.sql.exec(
          `SELECT id FROM "user" WHERE email = 'registration@example.com'`,
        );
        for (const userId of [active.id, "privacy-alice", "missing-account"])
          await assert.rejects(
            service.expediteAccountDeletion(env, userId),
            (error) => error.status === 409,
          );
      },
    );
  } finally {
    await fixture.drop();
  }
});
