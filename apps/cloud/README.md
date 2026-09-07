# @liaoran/cloud

Cloudflare Workers app — Hono routes + Better-Auth + Durable Objects. Hosts the API, serves the built `apps/web` bundle, and runs each `agent_task` inside a `LiaoranTaskAgent` Durable Object.

## Local development

```bash
cp apps/cloud/.dev.vars.example apps/cloud/.dev.vars
# fill in BETTER_AUTH_SECRET and WORKSPACE_SHARE_SIGNING_KEY
# (generate each independently with: openssl rand -hex 32)
pnpm --dir apps/cloud db:init:local   # initializes a fresh PostgreSQL database
pnpm dev                                          # wrangler dev + vite
```

The wrangler dev listener defaults to `http://localhost:8787`. In containerized environments it's reached at `http://host.docker.internal:8787` instead — set `BETTER_AUTH_URL` to whichever host the **browser** sees, not what the worker binds to (see "Pitfalls" below).

Log in by typing a display name on the local sign-in screen. The page slugs the name (e.g. `zweb` → `zweb@local.liaoran.com`) and uses `liaoran-local-auth` as the password — first submit auto-creates the Better-Auth user, subsequent ones sign in.

### Hyperdrive / Postgres connection

`HYPERDRIVE` is the database binding for both auth/control data and user business data.
The server uses PostgreSQL 15-compatible SQL with the `pg` driver and Drizzle.
Local development defaults to the `liaoran` database at
`host.docker.internal:5432`, using the local-only `liaoran` credentials.
The database must already exist; this configuration does not create it.
For a different development database or credentials, override the URL in the
shell running `pnpm dev`:

```bash
export CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE='postgres://user:password@localhost:5432/liaoran'
```

Keep private and production credentials out of source control. Deployed
Workers use the Hyperdrive configuration ID instead of this local URL.
Local connections bypass Hyperdrive's pooling and query cache; see the
[Cloudflare local-development guide](https://developers.cloudflare.com/hyperdrive/configuration/local-development/).

### Cloud tests

Run tests against a **dedicated PostgreSQL test server**, not a development or
production database. The test login needs `CREATEDB` and permission to create/grant
the restricted `liaoran_app` role used by the production initializer.

`TEST_POSTGRES_ADMIN_URL` defaults to
`postgres://liaoran:liaoran@host.docker.internal:5432/liaoran_test`. The database
`liaoran_test` must already exist; it is only the administrative connection
target, not a database whose contents the harness clears.

```bash
pnpm --filter @liaoran/cloud test
```

Run `pnpm test` at the repository root for all workspace tests. To use a different
test server or login, override `TEST_POSTGRES_ADMIN_URL` in the invoking shell.
Turbo passes that override only to the cloud test task; that task is not cached
so PostgreSQL initialization and isolation checks run every time.

Global setup creates a random `liaoran_test_<uuid>` database, applies
`migrations/postgres/0000_init.sql`, and points the test Hyperdrive binding at it.
Tests run sequentially, drain UserData background work, and clear SQL/DO state
between cases. Teardown drops only the database created by that run. The harness
never falls back to `DATABASE_URL` or Wrangler's development connection, and
refuses administrative fixture operations outside its own disposable database.
The cluster-level `liaoran_app` role is retained for subsequent runs.

### Database initialization and ownership

Use `pnpm --dir apps/cloud db:init:local` once against a fresh development database.
For another environment, set `DATABASE_URL` in the invoking shell and run
`pnpm --dir apps/cloud db:init`. This executes the PostgreSQL baseline atomically;
it does not import SQLite data, wipe existing tables, or support in-place upgrades.
Neither `pnpm dev` nor an HTTP/DO request executes schema migrations.

The initial SQL is `migrations/postgres/0000_init.sql`; server table definitions
are in `src/db/control/schema.ts` and `src/db/user/schema.ts`.
The initializer needs permission to create the restricted `liaoran_app` role
and grant it to the migration login. Grant that role separately to the login used
by Hyperdrive if it differs: `GRANT liaoran_app TO your_runtime_login;`.
Do not make `liaoran_app` a superuser, table owner, login, or BYPASSRLS role.

User business tables use `tenant_key` (the existing UserData DO ID), composite
keys and forced row-level security. Each transaction uses `SET LOCAL ROLE` and
a transaction-local tenant setting; tenant writes and sync publication commit
together. No tenant setting or socket is shared between invocations.
Control tables remain global for authentication, billing, and authorized backoffice use.

The `control-db` and `user-db` modules describe access scopes, not separate
databases. Both use the same Hyperdrive binding. Ordinary tenant SQL runs directly
against PostgreSQL without a UserData RPC. Synchronized entity writes still go
through UserData so change publication, WebSocket notifications, and reminders
remain coordinated. Plain SQL cannot write synchronized entities.

`UserDb.sqlTransaction()` groups non-sync SQL on one tenant-scoped connection;
do not call DO/sync operations inside it. AI usage summaries and settlement cursors
commit or roll back together, with no reverse-delta compensation. Tenant
`sync_meta` initialization is in `src/sync/metadata.ts`; it initializes the sync
protocol, not a database schema or a per-user database.

Push registration has one authoritative `push_installations` table. There is no
per-tenant token cache or separate ownership mirror. Claim, transfer, and pruning
commit in one transaction. The claim ID still protects new registrations from
stale logout requests and delayed Expo receipts. Reads always filter by the
authenticated owner. SQL logs identify one `postgres` database and distinguish
global/tenant access using `scope` and `tenantKey`; bind values are not logged.

Backoffice reads the latest recorded billing period directly from `usage_periods`,
in one batch per page of users, using the same `liaoran_app` role. Only the
admin-authorized query sets `app.backoffice_usage_read` within a read-only
transaction. Its SELECT policy applies only to usage, not to other tenant tables;
the flag expires with the transaction. No duplicate `user_usage_snapshots` table
or throttled copy is needed. Workspace size sampling still updates `usage_periods`;
reminder and Agent scheduling are unchanged.

**Disable Hyperdrive query caching** for this binding. Sessions, share revocations,
entitlements and sync cursors need current reads; writes do not invalidate cached reads.
Tenant isolation also depends on transaction-local RLS settings, which must not
be bypassed by serving a query result cached outside its tenant transaction.
Configure this in Cloudflare before deploying:

```bash
pnpm --dir apps/cloud exec wrangler hyperdrive update <hyperdrive-id> --caching-disabled=true
```

See [Hyperdrive query caching](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/).

`UserData` retains WebSockets, alarms, and reminder scheduling in DO storage;
its business SQL runs against PostgreSQL. Agent/UserWorkspace-managed DO storage,
R2 files, and client offline SQLite are unchanged. Removing local Wrangler state
does not reset PostgreSQL. Use a separate fresh development database when a reset
is needed; do not wipe Agent/UserWorkspace state just to initialize business tables.

### Existing PostgreSQL databases: direct backoffice usage reads

The fresh initializer includes the usage SELECT policy. An existing database
needs the policy before deploying direct reads; no extra database role is needed.
As a database administrator, apply:

```sql
CREATE POLICY backoffice_usage_read ON public.usage_periods
  FOR SELECT TO liaoran_app
  USING ((select current_setting('app.backoffice_usage_read', true)) = 'on');
```

The old snapshot table and sync timestamp column are ignored and can remain.
No data deletion or DO reset is required; `db:init` is only for fresh databases.

The consolidated push schema is also included in the fresh baseline. Existing
databases must have the `push_installations` table before running the updated
push service. This refactor does not copy old push records or apply in-place DDL;
clients register against the new table on their next token registration.

## Environment variables

| Var                                     | Required                                           | Where it's set               | Notes                                                                                                                                                                                                                          |
| --------------------------------------- | -------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `BETTER_AUTH_SECRET`                    | yes                                                | secret                       | Random 32+ byte hex (`openssl rand -hex 32`). Signs session cookies.                                                                                                                                                           |
| `WORKSPACE_SHARE_SIGNING_KEY`           | yes                                                | secret                       | Dedicated random 32+ byte key (`openssl rand -hex 32`) used to derive stable workspace share URLs. Do not reuse `BETTER_AUTH_SECRET`.                                                                                          |
| `BETTER_AUTH_URL`                       | recommended                                        | secret                       | Origin used to mint cookies and OAuth callback URLs. Must match the host the browser sees.                                                                                                                                     |
| `BETTER_AUTH_COOKIE_DOMAIN`             | optional                                           | secret / dashboard var       | Root cookie domain override for cross-subdomain sessions. `liaoran.com` is inferred in production.                                                                                                                             |
| `BETTER_AUTH_TRUSTED_ORIGINS`           | when extra static frontends use a different origin | secret / dashboard var       | Comma-separated frontend origins trusted by Better-Auth and CORS. `https://m.liaoran.com` is built in.                                                                                                                         |
| `GITHUB_CLIENT_ID`                      | for GitHub signin                                  | secret                       | OAuth app client id.                                                                                                                                                                                                           |
| `GITHUB_CLIENT_SECRET`                  | for GitHub signin                                  | secret                       | OAuth app client secret.                                                                                                                                                                                                       |
| `GOOGLE_CLIENT_ID`                      | for Google signin                                  | secret                       | OAuth 2.0 client id from Google Cloud Console.                                                                                                                                                                                 |
| `GOOGLE_CLIENT_SECRET`                  | for Google signin                                  | secret                       | OAuth 2.0 client secret. Pair with `GOOGLE_CLIENT_ID`; either both or neither.                                                                                                                                                 |
| `APPLE_CLIENT_ID`                       | for Apple signin                                   | secret                       | Apple Service ID (not Team ID).                                                                                                                                                                                                |
| `APPLE_TEAM_ID`                         | for Apple signin                                   | secret                       | Apple Developer Team ID used as the JWT issuer when dynamically signing Apple client secrets.                                                                                                                                  |
| `APPLE_KEY_ID`                          | for Apple signin                                   | secret                       | Key ID for the Sign in with Apple `.p8` private key.                                                                                                                                                                           |
| `APPLE_PRIVATE_KEY`                     | for Apple signin                                   | secret                       | Sign in with Apple `.p8` private key PEM. The Worker signs the short-lived client secret JWT.                                                                                                                                  |
| `APPLE_CLIENT_SECRET`                   | optional Apple fallback                            | secret                       | Pre-generated signed JWT client secret. Used only when dynamic `.p8` signing fields are not configured.                                                                                                                        |
| `APPLE_APP_BUNDLE_IDENTIFIER`           | for native iOS Apple signin                        | secret / dashboard var       | iOS bundle id. Added as an accepted Apple id-token audience alongside `APPLE_CLIENT_ID`; required when the mobile app uses native Sign in with Apple.                                                                          |
| `CLOUDFLARE_ACCOUNT_ID`                 | Cloudflare API and Sandbox backups                 | `wrangler.jsonc` `vars`      | Account scope for the live Workers AI catalog and R2 backup signing.                                                                                                                                                                                                                        |
| `CF_API_TOKEN`                          | Cloudflare API                                     | secret                       | Optional token for the live Workers AI model list. User data does not use the Cloudflare D1 REST API.                                                                                                                                                                                       |
| `IS_DEV`                                | dev only                                           | `.dev.vars`                  | Enables local-development behavior. User and control data both use the local PostgreSQL connection.                                                                                                                            |
| `BACKOFFICE_ADMIN_EMAILS`               | backoffice admin access                            | secret / `.dev.vars`         | Comma-separated canonical user emails allowed to open `/backoffice` and admin-only backoffice APIs.                                                                                                                            |
| `AI_PROVIDER`                           | required for AI runs                               | secret (prod) / `.dev.vars`  | Server-enforced provider, model, and connection configuration. See below.                                                                                                                                                      |
| `BRAVE_SEARCH_API_KEY`                  | optional                                           | secret (prod) / `.dev.vars`  | Brave Search subscription token. Unlocks the agent's `web_search` tool. See below.                                                                                                                                             |
| `STRIPE_SECRET_KEY`                     | for paid billing                                   | secret                       | Stripe restricted or secret key used by Checkout, Portal, and subscription lookups.                                                                                                                                            |
| `STRIPE_WEBHOOK_SECRET`                 | for paid billing                                   | secret                       | Signing secret for `/api/billing/stripe/webhook`.                                                                                                                                                                              |
| `STRIPE_PRICE_LOOKUP_KEYS_JSON`         | for paid billing                                   | `wrangler.jsonc` `vars`      | JSON map from paid plan and billing interval to Stripe Price lookup key, e.g. `{"pro":{"monthly":"liaoran_pro_monthly","yearly":"liaoran_pro_yearly"},"max":{"monthly":"liaoran_max_monthly","yearly":"liaoran_max_yearly"}}`. |
| `STRIPE_CHECKOUT_SUCCESS_URL`           | for paid billing                                   | `wrangler.jsonc` `vars`      | Checkout success redirect.                                                                                                                                                                                                     |
| `STRIPE_CHECKOUT_CANCEL_URL`            | for paid billing                                   | `wrangler.jsonc` `vars`      | Checkout cancel redirect.                                                                                                                                                                                                      |
| `STRIPE_PORTAL_RETURN_URL`              | for paid billing                                   | `wrangler.jsonc` `vars`      | Billing Portal return URL.                                                                                                                                                                                                     |
| `REVENUECAT_SECRET_API_KEY`             | for mobile paid billing                            | secret                       | RevenueCat v1 secret API key used only by the Worker to fetch subscriber entitlement state.                                                                                                                                    |
| `REVENUECAT_WEBHOOK_AUTHORIZATION`      | for mobile paid billing                            | secret                       | Exact Authorization header value configured in RevenueCat's webhook integration.                                                                                                                                               |
| `REVENUECAT_TEST_PUBLIC_API_KEY`        | local RevenueCat Test Store                        | `.dev.vars`                  | Dev-only public SDK key used as the iOS/Android fallback when `IS_DEV=1`. Do not use it for release builds.                                                                                                                    |
| `REVENUECAT_IOS_PUBLIC_API_KEY`         | for iOS subscriptions                              | Cloudflare var / `.dev.vars` | RevenueCat public iOS SDK key returned to authenticated native clients.                                                                                                                                                        |
| `REVENUECAT_ANDROID_PUBLIC_API_KEY`     | for Android subscriptions                          | Cloudflare var / `.dev.vars` | RevenueCat public Android SDK key returned to authenticated native clients.                                                                                                                                                    |
| `REVENUECAT_ENTITLEMENT_PLAN_KEYS_JSON` | for mobile paid billing                            | Cloudflare var / `.dev.vars` | JSON map from RevenueCat entitlement id to Liaoran plan, e.g. `{"liaoran_pro":"pro","liaoran_max":"max"}`.                                                                                                                     |
| `REVENUECAT_DEBUG`                      | optional RevenueCat diagnostics                    | `.dev.vars` / Cloudflare var | Set to `1` to log safe subscriber diagnostics: configured entitlement ids, RevenueCat entitlement keys, subscription product ids, selected plan, and selected product. Secrets and full subscriber payloads are not logged.    |
| `REVENUECAT_API_BASE_URL`               | optional RevenueCat test override                  | `.dev.vars`                  | Defaults to `https://api.revenuecat.com/v1`; tests use this to stub RevenueCat.                                                                                                                                                |

In dev, secrets and local-only overrides come from `apps/cloud/.dev.vars` (gitignored, copied from `.dev.vars.example`), while non-secret defaults can stay in `wrangler.jsonc` `vars`. In prod, set secret rows via `wrangler secret put` and keep non-secret vars in `wrangler.jsonc` or the Cloudflare dashboard.

Workspace share URLs use `WORKSPACE_SHARE_SIGNING_KEY` independently from
authentication. Set it before deploying with
`pnpm --dir apps/cloud exec wrangler secret put WORKSPACE_SHARE_SIGNING_KEY`.
Rotating it deliberately invalidates existing workspace share URLs.

Treat workspace share URLs as bearer credentials. The secret is part of the
request path, and Cloudflare invocation logs include fetch request URLs. Limit
log access and retention for this Worker; deployments that do not need request
URL logs can set `observability.logs.invocation_logs` to `false` (or isolate the
public share route in a Worker with that setting).

Workspace shares are live path grants stored in `UserData`; `UserWorkspace`
contains no share state. Replacing a file at the same path keeps its existing
share active. A missing or non-file path has its share row physically deleted
when its public URL, single-file share status, or share-management list is
checked. If a path is deleted and recreated before one of those checks, the
existing link applies to the recreated file. Stop sharing before reusing a
shared path for unrelated or sensitive content.

### `AI_PROVIDER` — server-enforced AI runtime

A JSON string that is the sole authority for the provider, model, and
connection used by every agent run. Users cannot select a provider/model or
store provider credentials. Historical `botConfig.provider`,
`botConfig.model`, `botConfig.ollamaBaseUrl`, and `providers:settings` values
are ignored; the legacy provider-settings row is deleted lazily when its
UserData database is next opened. Shape:

```json
{
  "provider": "claude",
  "model": "claude-3-5-sonnet-latest",
  "apiKey": "sk-ant-...",
  "baseUrl": ""
}
```

- `provider` + `model` are required and are projected into agent API responses
  as the effective server configuration. Stored agent values never override
  them.
- Official OpenAI, Anthropic, and OpenRouter providers require `apiKey`.
  Ollama requires `baseUrl` (the server origin, without `/v1`).
  `openai-compatible` requires `baseUrl` as described below and has an optional
  key. `workers-ai` requires the Worker `AI` binding instead of an API key.
- Credentials never appear in API responses, WebSocket broadcasts, Agent DO
  metadata, or UserData. `/providers` exposes only the selected provider and a
  `configured` boolean.
- Changing `AI_PROVIDER` immediately changes the runtime used by existing
  chats/runs too; provider/model values captured in old run metadata are audit
  snapshots only.
- Missing or incomplete configuration makes dispatch endpoints return 503
  `provider_not_configured`; there is no per-user fallback.
- `PUT` and `DELETE /api/ai/provider-settings/:provider` return 403.
  `POST /api/ai/test-model` is bodyless and tests only `AI_PROVIDER`.

For an arbitrary OpenAI-compatible service, use the dedicated
`openai-compatible` provider. `baseUrl` is the complete API root and must
include `/v1`; Liaoran removes trailing slashes, loads the model catalog from
`<baseUrl>/models`, and sends inference to `<baseUrl>/chat/completions`. The
API key is optional so no-auth local servers can be used:

```json
{
  "provider": "openai-compatible",
  "model": "local-model",
  "baseUrl": "http://host.docker.internal:8000/v1",
  "apiKey": ""
}
```

The configured URL must be reachable from the Worker runtime. It cannot be
overridden through a user request. When `apiKey` is omitted, Liaoran also
removes the synthetic Authorization header generated by the OpenAI SDK, so a
no-auth local endpoint receives no credential header.

Set in dev via a line in `.dev.vars`, and in prod via `wrangler secret put AI_PROVIDER`. **Do NOT add `AI_PROVIDER` to `wrangler.jsonc`'s `vars`** — Wrangler treats `vars` and `secrets` as the same namespace at deploy time, so a placeholder var (even `""`) would silently overwrite the secret on every `wrangler deploy`. The reader uses an index access on `unknown`, so the binding doesn't need to appear in `worker-configuration.d.ts` to compile.

`wrangler.jsonc` sets `"keep_vars": true` so deploys preserve out-of-config bindings; without it, `wrangler deploy` does a destructive sync of the bindings namespace and wipes any secret you set with `wrangler secret put`. Same flag protects `BETTER_AUTH_SECRET`, `GITHUB_CLIENT_*`, `GOOGLE_CLIENT_*`, `APPLE_*`, and `CF_API_TOKEN`.

### `BRAVE_SEARCH_API_KEY` — agent web search + fetch

The agent ships two paired read-only tools: `web_search` (Brave) and `web_fetch` (plain `fetch()` against any http/https URL). The fetch tool needs no secret. The search tool needs a Brave subscription token:

1. Sign up at <https://api.search.brave.com/app/dashboard> and create a subscription (the free tier covers 2k queries/month — plenty for personal use).
2. Copy the **Subscription Token**.
3. Dev: add `BRAVE_SEARCH_API_KEY=<token>` to `apps/cloud/.dev.vars`. Prod: `pnpm --dir apps/cloud exec wrangler secret put BRAVE_SEARCH_API_KEY` and paste the token.
4. Enable the tools on the agents that should use them: open Settings → Agents → the agent → Tools, check `web_search` and/or `web_fetch`, save. Tools are per-agent — an unchecked agent can't call the tool even with the key configured.

Until the secret is set, `web_search` answers `web_search is not configured.` instead of throwing — the rest of the agent run keeps making progress. The API key never leaves the worker.

`web_fetch` follows redirects, strips script/style noise out of HTML, decodes common entities, and caps the body at ~15k chars so a single fetch can't blow out the inference context. JS-rendered SPAs and paywalled pages come back as mostly-empty shells; if those become important in practice, upgrade to the Cloudflare Browser Rendering binding for headless Chromium rendering.

### Stripe billing

Paid billing uses Stripe Checkout for plan upgrades, Stripe Billing Portal for customer self-service, and a signed webhook to write provider-specific state into `billing_subscriptions`. The Worker then recomputes the final user plan in `user_entitlements`.

1. In Stripe, create one recurring Price for each paid plan interval and set the Price lookup keys to match `STRIPE_PRICE_LOOKUP_KEYS_JSON` (`liaoran_pro_monthly`, `liaoran_pro_yearly`, `liaoran_max_monthly`, and `liaoran_max_yearly` by default). Keep these lookup keys stable; the Worker resolves the active Price at checkout time.
2. Enable/configure Stripe Billing Portal for the account. Portal sessions will return to `STRIPE_PORTAL_RETURN_URL`.
3. Register the webhook endpoint at `${BETTER_AUTH_URL}/api/billing/stripe/webhook` and subscribe only to the events listed below.
4. Copy the endpoint signing secret (`whsec_...`) into `STRIPE_WEBHOOK_SECRET`. Set `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` in dev via `.dev.vars`; set them in production with `wrangler secret put`.
5. Keep price lookup keys and success/cancel/portal return URLs in `wrangler.jsonc` vars unless deploying a different environment.

Checkout and Portal remain unavailable in `/api/billing/usage` until all required Stripe config is present. This prevents a user from starting a paid checkout path that cannot be reconciled by webhook.

#### Stripe webhook events

In Stripe Dashboard, open **Developers → Webhooks → Add endpoint**, set the endpoint URL to `${BETTER_AUTH_URL}/api/billing/stripe/webhook`, then choose these events:

| Event                           | Why Liaoran needs it                                                                                                                                                             |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checkout.session.completed`    | Connects a completed Checkout Session back to the Liaoran `user_id` from `client_reference_id`, retrieves the created subscription, and makes the paid plan visible immediately. |
| `customer.subscription.created` | Records subscriptions created by Checkout or Stripe-side admin actions into `billing_subscriptions`.                                                                             |
| `customer.subscription.updated` | Reconciles renewals, plan changes, trial/grace/status changes, cancellation-at-period-end changes, and billing-period changes.                                                   |
| `customer.subscription.deleted` | Reconciles canceled or expired subscriptions so `user_entitlements` can fall back to the best remaining active subscription or Free.                                             |

Do not add broad `invoice.*`, `payment_intent.*`, or `charge.*` events for now. The current Worker ignores unknown event types after idempotency recording, so extra events only add noise and PostgreSQL writes without improving entitlement accuracy. Add new Stripe events only when `processStripeWebhookEvent` has explicit handling for them.

For local Stripe CLI testing, forward the same endpoint:

```bash
stripe listen --forward-to http://localhost:8787/api/billing/stripe/webhook
```

Copy the printed `whsec_...` value into `apps/cloud/.dev.vars` as `STRIPE_WEBHOOK_SECRET`.

#### Billing deployment checklist

Before deploying paid billing to a new environment:

```bash
# 1. Confirm non-secret vars in apps/cloud/wrangler.jsonc:
#    STRIPE_PRICE_LOOKUP_KEYS_JSON
#    STRIPE_CHECKOUT_SUCCESS_URL
#    STRIPE_CHECKOUT_CANCEL_URL
#    STRIPE_PORTAL_RETURN_URL

# 2. Push Stripe secrets.
pnpm --dir apps/cloud exec wrangler secret put STRIPE_SECRET_KEY
pnpm --dir apps/cloud exec wrangler secret put STRIPE_WEBHOOK_SECRET

# 3. Initialize a fresh PostgreSQL database (DATABASE_URL must be set).
pnpm --dir apps/cloud db:init

# 4. Deploy the Worker + bundled web app.
pnpm --dir apps/cloud run deploy
```

After deploy:

1. Open the billing page with a real account and confirm `/api/billing/usage` returns `billing.checkoutAvailable: true`.
2. Start a test-mode Checkout for Pro or Max. The Worker should create the Checkout Session with the user's id as `client_reference_id`.
3. Complete the Checkout and confirm the Stripe webhook returns HTTP 200.
4. Confirm `billing_subscriptions` has a Stripe row for the user with `provider_customer_id`, `provider_subscription_id`, `provider_product_id`, `plan`, `status`, and `environment`.
5. Confirm the user's `user_entitlements` row has the paid `plan` and matching billing period, with no provider-specific Stripe columns.
6. Confirm `billing_provider_events` has a `stripe` row for the processed event id.
7. Reload the billing page and confirm the Portal button appears after `provider_customer_id` is present.

If Stripe config is missing or incomplete, checkout and portal actions stay
disabled instead of exposing a broken upgrade path.

### RevenueCat mobile billing

Mobile billing uses RevenueCat for App Store and Play Billing purchases. RevenueCat validates store receipts and sends webhook events; Liaoran uses PostgreSQL `user_entitlements` as the final entitlement source. Each RevenueCat sync writes one current snapshot row into `billing_subscriptions` with `provider = "revenuecat"` and `provider_subscription_id = <liaoran user id>`, then recomputes `user_entitlements`.

1. Install the native SDK packages in the React Native app. In this pnpm monorepo the committed dependency update is equivalent to:
   ```bash
   cd apps/mobile
   npm install --save react-native-purchases react-native-purchases-ui
   ```
2. In RevenueCat, create one project and connect the iOS and Android apps (`com.liaoran.app`).
3. Create two entitlements:
   - `liaoran_pro`
   - `liaoran_max`
4. Create or import the store products and attach them to the matching entitlement:
   - iOS App Store products:
     - `liaoran_pro_monthly` -> `liaoran_pro`
     - `liaoran_pro_yearly` -> `liaoran_pro`
     - `liaoran_max_monthly` -> `liaoran_max`
     - `liaoran_max_yearly` -> `liaoran_max`
   - Google Play products/base plans:
     - `liaoran_pro:monthly-auto` -> `liaoran_pro`
     - `liaoran_pro:yearly-auto` -> `liaoran_pro`
     - `liaoran_max:monthly-auto` -> `liaoran_max`
     - `liaoran_max:yearly-auto` -> `liaoran_max`
5. Create the default offering with four custom packages. The package identifiers are the stable IDs used by the mobile code; each package maps to equivalent iOS and Android store products in RevenueCat:
   - `liaoran_pro_monthly`: iOS `liaoran_pro_monthly`, Android `liaoran_pro:monthly-auto`
   - `liaoran_pro_yearly`: iOS `liaoran_pro_yearly`, Android `liaoran_pro:yearly-auto`
   - `liaoran_max_monthly`: iOS `liaoran_max_monthly`, Android `liaoran_max:monthly-auto`
   - `liaoran_max_yearly`: iOS `liaoran_max_yearly`, Android `liaoran_max:yearly-auto`

   Liaoran renders its own Pro/Max monthly/yearly purchase buttons, so RevenueCat Paywalls are not required. Do not use the Google Play `product:base-plan` strings as package identifiers in code; they belong in the RevenueCat Offering's product mapping and in RevenueCat subscriber snapshots.

6. Set the Worker vars:
   - `REVENUECAT_ENTITLEMENT_PLAN_KEYS_JSON={"liaoran_pro":"pro","liaoran_max":"max"}`
   - `REVENUECAT_IOS_PUBLIC_API_KEY=appl_...`
   - `REVENUECAT_ANDROID_PUBLIC_API_KEY=goog_...`
   - Local Test Store only: `REVENUECAT_TEST_PUBLIC_API_KEY=REDACTED_REVENUECAT_TEST_STORE_KEY`
   - Local diagnostics only: `REVENUECAT_DEBUG=1`
7. Create a RevenueCat v1 secret API key and set it as `REVENUECAT_SECRET_API_KEY`.
8. In RevenueCat **Integrations → Webhooks**, add `${BETTER_AUTH_URL}/api/billing/revenuecat/webhook`. Configure an Authorization header and copy the exact value into `REVENUECAT_WEBHOOK_AUTHORIZATION`. Send both sandbox and production events.

After webhook delivery, the Worker calls RevenueCat v1 `GET /subscribers/{app_user_id}` and grants access from `subscriber.entitlements` entries that match `REVENUECAT_ENTITLEMENT_PLAN_KEYS_JSON`. It does not derive entitlement state directly from each webhook event. Webhook retries are idempotent through `billing_provider_events`.

RevenueCat v2 API keys are useful for one-off project configuration audits, such as checking products, entitlements, offerings, or packages. Runtime subscriber sync intentionally stays on v1 because v1 returns the current entitlement map directly.

Native purchases require an Expo development build or App Store / Play build. Expo Go can preview the screen, but it cannot complete real store purchases. RNW/web keeps using Stripe; RevenueCat Web Billing is intentionally not enabled here.

The mobile screen uses these SDK entry points:

- `Purchases.configure({ apiKey, appUserID })`, with `appUserID` set to the Liaoran user id returned by `/api/billing/revenuecat/config`.
- `Purchases.getOfferings()` plus `Purchases.purchasePackage(...)` for the selected custom package; entitlement truth comes from the Worker via `/api/billing/revenuecat/sync`.
- `Purchases.restorePurchases()` for restore.
- `RevenueCatUI.presentCustomerCenter()` for subscription management after a user has purchased or needs store-side subscription help.

#### RevenueCat deployment checklist

```bash
# Required server-side values.
pnpm --dir apps/cloud exec wrangler secret put REVENUECAT_SECRET_API_KEY
pnpm --dir apps/cloud exec wrangler secret put REVENUECAT_WEBHOOK_AUTHORIZATION

# Public SDK keys and mapping vars can be set in the Cloudflare dashboard
# or with wrangler vars. For local dev, put them in apps/cloud/.dev.vars.
# REVENUECAT_TEST_PUBLIC_API_KEY=REDACTED_REVENUECAT_TEST_STORE_KEY
# REVENUECAT_IOS_PUBLIC_API_KEY=appl_...
# REVENUECAT_ANDROID_PUBLIC_API_KEY=goog_...
# REVENUECAT_ENTITLEMENT_PLAN_KEYS_JSON={"liaoran_pro":"pro","liaoran_max":"max"}
# REVENUECAT_DEBUG=1
```

After deploy:

1. Sign in on a native iOS/Android build and open Usage and Plan. `/api/billing/revenuecat/config` should return `available: true` for the platform.
2. Buy a sandbox Pro or Max monthly/yearly package from the native billing buttons. The app calls `/api/billing/revenuecat/sync` after purchase so the plan can update before the webhook arrives.
3. Confirm `billing_subscriptions` has a `revenuecat` row with `provider_customer_id`, `provider_subscription_id`, `provider_product_id`, `plan`, `status`, and `environment`.
4. Confirm `user_entitlements.plan` matches the purchased plan.
5. Trigger RevenueCat's test webhook or a sandbox renewal/cancellation and confirm `/api/billing/revenuecat/webhook` returns HTTP 200 and creates a `billing_provider_events` row.

## Deploying to Cloudflare

### One-time setup per Cloudflare account

Create a PostgreSQL database, initialize it with `db:init`, and configure a
cache-disabled Hyperdrive connection. Set its ID in `wrangler.jsonc` under
`hyperdrive`. Production credentials belong in Hyperdrive, not source control.
Use the primary PostgreSQL endpoint for read-after-write consistency.

Create the R2 bucket if it does not exist:

```bash
pnpm --dir apps/cloud exec wrangler r2 bucket create liaoran-artifacts
```

Replace `vars.CLOUDFLARE_ACCOUNT_ID` and bucket names for the target account.
There is no D1 binding. Historical DO migration tags remain because the DO
classes still own coordination and agent/workspace storage.

### Deploy

```bash
# push every secret (one-time, then again whenever a value changes)
pnpm --dir apps/cloud exec wrangler secret put BETTER_AUTH_SECRET
pnpm --dir apps/cloud exec wrangler secret put WORKSPACE_SHARE_SIGNING_KEY
pnpm --dir apps/cloud exec wrangler secret put BETTER_AUTH_URL
# Optional: only needed when an extra deployed static frontend uses a different
# origin from the API Worker. https://m.liaoran.com is already trusted.
pnpm --dir apps/cloud exec wrangler secret put BETTER_AUTH_TRUSTED_ORIGINS
pnpm --dir apps/cloud exec wrangler secret put GITHUB_CLIENT_ID
pnpm --dir apps/cloud exec wrangler secret put GITHUB_CLIENT_SECRET
# Optional — only needed for Google signin.
pnpm --dir apps/cloud exec wrangler secret put GOOGLE_CLIENT_ID
pnpm --dir apps/cloud exec wrangler secret put GOOGLE_CLIENT_SECRET
pnpm --dir apps/cloud exec wrangler secret put CF_API_TOKEN
# Set vars.CLOUDFLARE_ACCOUNT_ID in wrangler.jsonc for the target account.
# With keep_vars=true, older deployments may retain the removed CF_ACCOUNT_ID
# binding. Delete that legacy variable once in the Cloudflare dashboard.
# Optional — only needed for the agent's web_search tool.
pnpm --dir apps/cloud exec wrangler secret put BRAVE_SEARCH_API_KEY
# Optional — only needed for the /backoffice operator UI and APIs.
pnpm --dir apps/cloud exec wrangler secret put BACKOFFICE_ADMIN_EMAILS
# Required for paid Stripe billing.
pnpm --dir apps/cloud exec wrangler secret put STRIPE_SECRET_KEY
pnpm --dir apps/cloud exec wrangler secret put STRIPE_WEBHOOK_SECRET
# Required for mobile App Store / Play Billing via RevenueCat.
pnpm --dir apps/cloud exec wrangler secret put REVENUECAT_SECRET_API_KEY
pnpm --dir apps/cloud exec wrangler secret put REVENUECAT_WEBHOOK_AUTHORIZATION

# initialize a fresh PostgreSQL database once; DATABASE_URL must be set
pnpm --dir apps/cloud db:init

# build apps/web and deploy the worker
# (`run` is required — `pnpm deploy` is a pnpm built-in that shadows the script)
pnpm --dir apps/cloud run deploy
```

After the first deploy:

1. Set `BETTER_AUTH_URL` to your deployed origin, e.g. `https://liaoran.example.com`. No trailing slash.
2. In the GitHub OAuth app settings, register the production callback: `${BETTER_AUTH_URL}/api/auth/callback/github`.
3. If Google signin is on, add `${BETTER_AUTH_URL}/api/auth/callback/google` as an authorized redirect URI on the Google OAuth client and publish the consent screen (or keep yourself on the test-user list while unverified).
4. If Apple signin is on, create a Sign in with Apple Service ID, set its Return URL to `${BETTER_AUTH_URL}/api/auth/callback/apple`, and set `APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, and `APPLE_PRIVATE_KEY` Worker secrets. Keep `APPLE_CLIENT_ID` as the Service ID for web/RNW OAuth. If native iOS Apple signin is enabled, also set `APPLE_APP_BUNDLE_IDENTIFIER` to the app bundle id so native identity tokens pass audience validation. The Worker signs Apple's short-lived `client_secret` JWT at runtime and caches it in-memory. Apple requires an HTTPS return URL and does not accept localhost/plain-HTTP callbacks.
5. Hit `/api/auth/sign-up/email` (or your sign-in surface) to verify auth round-trips.

Provider callbacks stay on the Cloud Worker. For RNW, `https://m.liaoran.com/auth/callback` is only the app callback passed through Better-Auth after the provider flow completes; do not add it to Google, GitHub, or Apple provider callback settings.

### Deploy mobile RNW to Cloudflare Pages

`apps/mobile/wrangler.jsonc` is a Pages config for the static RNW export. It points Wrangler at `apps/mobile/dist/` via `pages_build_output_dir`.

```bash
# one-time, if the Pages project does not exist yet
pnpm --dir apps/cloud exec wrangler pages project create liaoran-mobile --production-branch master

# build apps/mobile/dist and upload it to Pages
LIAORAN_CLOUD_URL=https://liaoran.example.com pnpm --dir apps/mobile run deploy:rnw
```

Use the deployed Worker/API origin for `LIAORAN_CLOUD_URL`; the Pages site is static and still talks to the Cloud Worker for auth and data. `https://m.liaoran.com` is trusted by default for the production API, including RNW OAuth completion. When `BETTER_AUTH_URL` is under `liaoran.com`, Better-Auth cookies are issued for the `liaoran.com` root domain so logged-in users redirected from `https://liaoran.com` can restore their session on `https://m.liaoran.com`. If you also use a raw Pages URL or another custom domain, set `BETTER_AUTH_TRUSTED_ORIGINS=https://liaoran-mobile.pages.dev` on the Cloud Worker. Multiple frontend origins are comma-separated.

### Pitfalls

- **`BETTER_AUTH_URL` hostname mismatch.** In dev, Better-Auth scopes the session cookie to whatever host this resolves to. If it's `http://localhost:8787` but the page is loaded at `http://host.docker.internal:8787`, the cookie lands on `localhost`, the browser doesn't replay it, and you get an infinite re-login loop. Match exactly what `window.location.origin` shows in the browser. In production, `auth-server.ts` enables Better-Auth cross-subdomain cookies for `liaoran.com`; for a different custom domain, set `BETTER_AUTH_COOKIE_DOMAIN` to the root domain. (CSRF origin checks are auto-relaxed via `trustedOrigins` in `auth-server.ts` for the request host and, in `IS_DEV=1`, loopback/private LAN preview origins such as `http://192.168.1.5:4174`; OAuth callbacks still depend on `BETTER_AUTH_URL` being right.)
- **OAuth callback drift.** When you change `BETTER_AUTH_URL`, the provider callback URLs must change in lockstep — they have to match exactly or the callback rejects.
- **Apple local testing.** Apple Sign in requires an HTTPS Service ID Return URL. Use a tunnel/custom HTTPS dev origin and set `BETTER_AUTH_URL` to that origin; `http://localhost:8787/api/auth/callback/apple` will not work.
- **Apple client secret shape.** Apple does not issue a permanent OAuth client secret. It requires an ES256 JWT signed with your Apple Developer `.p8` key, with `aud=https://appleid.apple.com`, `sub=APPLE_CLIENT_ID`, and an expiration no more than six months out. The Worker generates a 175-day token from `APPLE_TEAM_ID` / `APPLE_KEY_ID` / `APPLE_PRIVATE_KEY`; `APPLE_CLIENT_SECRET` is only a fallback when those dynamic signing fields are absent.
- **Apple native iOS token audience.** Native iOS Sign in with Apple returns an identity token for the app bundle id, while web/RNW OAuth uses the Apple Service ID. Set both `APPLE_CLIENT_ID` and `APPLE_APP_BUNDLE_IDENTIFIER`; the Worker config accepts both audiences for Apple id-token sign-in.
- **Workers AI model list in dev.** Without `CF_API_TOKEN` the selected Workers AI provider's model catalog falls back to a curated static list (`WORKERS_AI_FALLBACK` in `ai-providers.ts`). That's intentional — set the token only if you want the live catalog.
