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

Workers AI uses `ai.remote: true` so local Workers can call Cloudflare's models.
The `dev` script uses `wrangler dev` with no `--local` flag: that flag disables
remote bindings and causes `Binding AI needs to be run remotely` when invoking AI.
Worker code, Durable Objects, and the configured development PostgreSQL connection
run locally. AI inference uses the logged-in Cloudflare account and its usage quota.
Authenticate Wrangler with `pnpm --dir apps/cloud exec wrangler login` when needed,
then restart `pnpm dev` after changing the binding or provider configuration.
See [Cloudflare remote bindings](https://developers.cloudflare.com/workers/local-development/#remote-bindings).

With `IS_DEV=1`, log in using an email address and verification code `000000`.
No verification email is sent in this mode. Accept the displayed registration
agreement before continuing. Production email delivery requires its own setup
and does not use the development code.

### Connected apps

Set `COMPOSIO_API_KEY` in `apps/cloud/.dev.vars` for local use and as a Worker secret in production. Use separate Composio projects for different environments. The project key needs catalog read access, session management and tool execution, and permission to list and delete connected accounts. Keep it on the Worker.

Open **Settings → Apps** in the selected personal or team space. Each space has its own Composio session and connected accounts. In a team, the owner manages connections. Owners and editors can ask agents to use them. Viewers can browse the catalog, available actions and connection status. Member-initiated calls check the member’s current role. Scheduled automations run as the space.

Connections and agent calls use the selected space’s `mcpAccess` plan feature. Owners can still disconnect after a downgrade. Without the secret, the Apps page reports that connections are unavailable and custom MCP servers keep working.

### Hyperdrive / Postgres connection

`HYPERDRIVE` is the database binding for both global account data and tenant business data.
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

Global setup creates a random `liaoran_test_<uuid>` database, applies all SQL files
in `migrations/postgres/`, and points the test Hyperdrive binding at it.
Tests run sequentially, drain UserData background work, and clear SQL/DO state
between cases. Teardown drops only the database created by that run. The harness
never falls back to `DATABASE_URL` or Wrangler's development connection, and
refuses administrative fixture operations outside its own disposable database.
The cluster-level `liaoran_app` role is retained for subsequent runs.

### Database initialization and ownership

Use `pnpm --dir apps/cloud db:migrate:local` to initialize or upgrade the configured
development database. It reads the Hyperdrive local connection from `wrangler.jsonc`,
or `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` when set. For another
environment, set `DATABASE_URL` in the invoking shell:

```sh
pnpm --dir apps/cloud db:migrate --status # inspect without writing
pnpm --dir apps/cloud db:migrate          # apply pending migrations
```

The database version marker is `drizzle.__drizzle_migrations`. It stores each
executed SQL file's full filename in `name` (for example, `0001_ai_usage.sql`), SHA-256
hash, and journal timestamp. Running `db:migrate` also adds this column to older
tracking tables and fills filenames for verified records without replaying SQL.
`--status` remains read-only, including on tracking tables without this column.
Inspect the recorded files with:

```sql
SELECT id, name, hash, created_at
FROM drizzle.__drizzle_migrations
ORDER BY created_at, id;
```

The script reads
`migrations/postgres/meta/_journal.json`, verifies recorded hashes and ordering,
and skips completed migrations. A PostgreSQL advisory lock serializes concurrent
runners. All pending SQL and migration records commit in one transaction; a
failure rolls them back together. Applied SQL files must remain unchanged; add a
new migration for subsequent changes. Migration SQL must support transactions.

`0000_init.sql` and its snapshot preserve the committed initial schema unchanged.
**`0001_ai_usage.sql`** contains the subsequent schema changes: `ai_models`,
`ai_usage_costs`, task markup, and soft deletion, including runtime grants and
forced tenant isolation. Immediate AI billing reuses the existing settlement fields
and needs no additional schema migration. `0002_ai_decisions.sql` added the
decision accounting table and cost-detail references;
`0012_billing_lifecycles.sql` removes them.
Fresh databases apply all migrations; existing databases apply the pending files.

An untracked database matching the complete `0000_init` schema can be adopted
without replaying its initial SQL, then upgraded normally. Later migrations are
never inferred from schema shape alone.

Existing development databases may have completed the earlier four-file draft
chain or the merged `0001_init` draft. For these known histories, `db:migrate`
verifies exact hashes/timestamps and the complete `0001_ai_usage` schema (including
RLS policies and grants), then replaces only migration markers with `0000_init`
and `0001_ai_usage` atomically, then applies pending migrations such as `0002`.
Existing business rows and table objects are retained.
`postgres-superseded-history.json` stores those draft checksums, not executable SQL.
Incomplete or modified draft histories and partial schemas are rejected.
`--status` reports proposed marker replacements and pending SQL without writing.

`db:init` and `db:init:local` use the same tracking and transaction logic, but
require an empty database. Use `db:migrate` for subsequent upgrades. Neither
`pnpm dev` nor an HTTP/DO request executes schema migrations.

Agent task deletion sets `agent_tasks.deleted_at`. Completed, failed, and stopped
runs can be deleted; active runs must be stopped or ended first. Deleted runs are
hidden from lists, counts, detail/runtime endpoints, chat reuse, and execution
queues. Task rows, retained AI usage cost details, and Agent
conversation storage remain intact. Late usage can still be recorded and charged
against a deleted task. Soft-deleted runs are not treated as orphaned Agent storage
by garbage collection. Soft deletion is included in `0001_ai_usage.sql`.

Migration integration tests run before the cloud test suite, or separately with
`pnpm --dir apps/cloud test:migrations`; they only create disposable test databases.

The initial SQL is `migrations/postgres/0000_init.sql`; server table definitions
are in `src/db/schema/global.ts` and `src/db/schema/tenant.ts`.
The initializer needs permission to create the restricted `liaoran_app` role
and grant it to the migration login. Grant that role separately to the login used
by Hyperdrive if it differs: `GRANT liaoran_app TO your_runtime_login;`.
Do not make `liaoran_app` a superuser, table owner, login, or BYPASSRLS role.

User business tables use `tenant_key` (the application's `user.id`), composite
keys and forced row-level security. Each transaction uses `SET LOCAL ROLE` and
a transaction-local tenant setting; tenant writes and sync publication commit
together. No tenant setting or socket is shared between invocations.
Account and billing tables remain global for authentication, billing, and
authorized backoffice use.

The unified `src/db/index.ts` entrypoint exposes `createGlobalDb()` and
`getTenantDb(userId, env)` access scopes on the same Hyperdrive binding.
Ordinary tenant SQL runs directly
against PostgreSQL without a UserData RPC. Synchronized entity writes still go
through UserData so change publication, WebSocket notifications, and reminders
remain coordinated. Plain SQL cannot write synchronized entities. Agent cursor
reads and commits run directly in tenant SQL transactions, without a DO RPC.

`TenantDb.sqlTransaction()` groups non-sync SQL on one tenant-scoped connection;
do not call DO/sync operations inside it. AI task totals, period charges,
and optional details commit or roll back together. Tenant sync
state initialization is in `src/sync/metadata.ts`; it creates the typed
`sync_tenant_state` row containing the protocol version, generation, and cursor,
not a database schema or a per-user database. Per-Agent committed and pending
cursors are stored in that same row, keyed by Agent ID. Sync storage has three
tables: tenant state, canonical entity changes, and durable batch receipts.

Push registration has one authoritative `push_installations` table. There is no
per-tenant token cache or separate ownership mirror. Claim, transfer, and pruning
commit in one transaction. The claim ID still protects new registrations from
stale logout requests and delayed Expo receipts. Reads always filter by the
authenticated owner. SQL logs identify one `postgres` database and distinguish
global/tenant access using `scope` and `tenantKey`; bind values are not logged.

Backoffice reads the usage of the current credit period, or of the latest one
before it when the current one has no usage yet, directly from `usage_periods`,
in one batch per page of users, using the same `liaoran_app` role. The user page
also lists the usage of that account's latest 24 credit periods under **Usage history**. Only the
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

`user.do_id` is routing metadata, not a tenant key. UserData persists the
validated user ID in DO storage so cold starts and alarms restore the same SQL
scope. Anonymous share resolution can recover this identity from `user.do_id`.
This refactor assumes a fresh database; it does not rewrite historical DO-ID
keys or import old data.

`UserData` retains WebSockets, alarms, and reminder scheduling in DO storage;
its business SQL runs against PostgreSQL. Agent/UserWorkspace-managed DO storage,
Sandbox backups in R2, and client offline SQLite stay separate. Removing local
Wrangler state does not reset PostgreSQL. Use a separate fresh development database when a reset
is needed; do not wipe Agent/UserWorkspace state just to initialize business tables.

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
| `IS_DEV`                                | dev only                                           | `.dev.vars`                  | Enables local-development behavior. Global and tenant data use the local PostgreSQL connection.                                                                                                                            |
| `BACKOFFICE_ADMIN_EMAILS`               | backoffice admin access                            | secret / `.dev.vars`         | Comma-separated canonical user emails allowed to open `/backoffice` and admin-only backoffice APIs.                                                                                                                            |
| `APP_REVIEW_LOGIN_CODES_JSON` | optional App Store / Google Play reviewer access | secret | JSON object mapping dedicated lowercase reviewer email addresses to independently generated six-digit login codes. Store the addresses and codes in Cloudflare secrets and the stores' private review instructions. |
| `AI_PROVIDER`                           | required for AI runs                               | secret (prod) / `.dev.vars`  | Server-enforced provider, model, and connection configuration. See below.                                                                                                                                                      |
| `AI_USAGE_DETAIL_MODE` | optional | `wrangler.jsonc` `vars` / `.dev.vars` | `all` (default), `unpriced`, or `off`. Controls per-call cost detail persistence, independently of accounting and SQL logging. |
| `STRIPE_SECRET_KEY`                     | for paid billing                                   | secret                       | Stripe restricted or secret key used by Checkout, Portal, and subscription lookups. A restricted key also needs read and write access to Subscription schedules, which hold a plan change that waits for the renewal.                                                                                                                                            |
| `STRIPE_WEBHOOK_SECRET`                 | for paid billing                                   | secret                       | Signing secret for `/api/billing/stripe/webhook`.                                                                                                                                                                              |
| `STRIPE_PRICE_LOOKUP_KEYS_JSON`         | for paid billing                                   | `wrangler.jsonc` `vars`      | JSON map from paid plan and billing interval to Stripe Price lookup key, e.g. `{"pro":{"monthly":"liaoran_pro_monthly","yearly":"liaoran_pro_yearly"},"max":{"monthly":"liaoran_max_monthly","yearly":"liaoran_max_yearly"}}`. |
| `STRIPE_CHECKOUT_SUCCESS_URL`           | for paid billing                                   | `wrangler.jsonc` `vars`      | Checkout success redirect.                                                                                                                                                                                                     |
| `STRIPE_CHECKOUT_CANCEL_URL`            | for paid billing                                   | `wrangler.jsonc` `vars`      | Checkout cancel redirect.                                                                                                                                                                                                      |
| `STRIPE_PORTAL_RETURN_URL`              | for paid billing                                   | `wrangler.jsonc` `vars`      | Billing Portal return URL.                                                                                                                                                                                                     |
| `STRIPE_CREDITS_SUCCESS_URL`            | optional                                           | `wrangler.jsonc` `vars`      | Credit top-up success redirect. Defaults to `/settings/billing?topup=success` on the checkout success origin.                                                                                                            |
| `STRIPE_CREDITS_CANCEL_URL`             | optional                                           | `wrangler.jsonc` `vars`      | Credit top-up cancel redirect. Defaults to `/settings/billing?topup=cancelled` on the checkout success origin.                                                                                                           |
| `REVENUECAT_SECRET_API_KEY`             | for mobile paid billing                            | secret                       | RevenueCat v1 secret API key used only by the Worker to fetch subscriber entitlement state.                                                                                                                                    |
| `REVENUECAT_WEBHOOK_AUTHORIZATION`      | for mobile paid billing                            | secret                       | Exact Authorization header value configured in RevenueCat's webhook integration.                                                                                                                                               |
| `REVENUECAT_V2_SECRET_API_KEY`          | optional, for store plan changes and amounts paid | secret                       | RevenueCat v2 secret API key of this project with read access to Customer information and Project configuration. Used to read the product a store subscription renews into, which plan that product belongs to, and the amount of each store payment. |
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

Workspace shares are live path grants stored in PostgreSQL and managed by
`UserData`; `UserWorkspace`
contains no share state. Replacing a file at the same path keeps its existing
share active. A missing or non-file path has its share row physically deleted
when its public URL, single-file share status, or share-management list is
checked. If a path is deleted and recreated before one of those checks, the
existing link applies to the recreated file. Stop sharing before reusing a
shared path for unrelated or sensitive content.

### `AI_PROVIDER` — server-enforced AI runtime

A JSON string that controls the provider, model and connection for every AI mode.
Supported providers are `cloudflare`, `openrouter`, and `custom`. Each mode has its own credentials:

```json
{
  "low": {
    "provider": "cloudflare",
    "model": "openai/gpt-4.1",
    "baseUrl": "https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID/ai",
    "apiKey": "your-cloudflare-api-token"
  },
  "medium": { "provider": "openrouter", "model": "your-medium-model", "apiKey": "your-openrouter-key" },
  "high": { "provider": "openrouter", "model": "your-high-model", "apiKey": "your-openrouter-key" }
}
```

- `low` is required. Chats and tasks without a configured Energy level use `low`.
  Set `medium` and `high` to choose models for those task levels. Each dispatch
  uses its selected level for the Agent, its sub-agents, compaction, and billing.
- Existing `normal` bindings supply `low`, and an existing single `energy` binding
  supplies `high`. Existing nested `energy` levels are read as top-level bindings.
- Every configured mode requires `provider`, `model` and a nonempty `apiKey`.
  Cloudflare also requires `baseUrl`, ending in `/accounts/YOUR_ACCOUNT_ID/ai`.
  OpenRouter defaults to `https://openrouter.ai/api/v1`; its custom root must end
  in `/v1`. The `custom` provider requires its OpenAI-compatible `baseUrl`.
  Trailing slashes are removed. Roots accept HTTP/HTTPS, without URL
  credentials, query parameters or fragments.
- The Agent's `read` tool sends an image (PNG, JPEG, GIF, WebP) or PDF of up to
  3.5 MB to the model in a user message after the tool result. Every configured
  model must accept image and PDF input; a model or provider that rejects one
  fails the run with the provider's error.
- Providers use HTTP and share the Chat Completions adapter. Cloudflare appends
  `/v1/chat/completions`. OpenRouter and `custom` append `/chat/completions`.
  OpenRouter reasoning signatures survive tool calls.
- Cloudflare uses a token with **Account > Workers AI > Read**, the `default` AI
  Gateway and disabled response caching. Third-party models require Unified Billing
  credits. Model inference uses HTTP without falling back to a global `CF_API_TOKEN`;
  the separate `AI` binding is used only for web search.
- Billing always uses the configured channel and model's official price. Legacy
  providers (`workers-ai`, `openai-compatible`, `typesafe`, `openai`, `claude`,
  `ollama`), unkeyed bindings, `pricingProvider` and `pricingModel` are rejected. The retired
  `AI_PRICING_OVERRIDES_JSON` environment variable is ignored and has no effect on billing.
- Historical `botConfig` provider/model fields remain readable but cannot override
  the server configuration. Agent responses project the `low` model.
  Changes to `AI_PROVIDER` also apply to existing chats and runs.
- Credentials never appear in API responses, WebSocket broadcasts, Agent metadata
  or UserData. `GET /api/ai/modes` exposes only mode, configured status, provider and
  model. Users cannot store credentials or choose models; provider-settings writes
  return 403.
- Missing or invalid configuration makes dispatch return 503
  `provider_not_configured`. `POST /api/ai/test-model` accepts `low`, `medium`,
  or `high` as its `mode`. An empty body or `{}` uses `low`.
  Invalid JSON, non-object bodies and invalid modes return 400 before inference.
  Cloudflare and `custom` require usable prices before inference. OpenRouter requires
  a valid reported cost at settlement. Missing or unpriceable costs fail the operation.

Set in dev via a line in `.dev.vars`, and in prod via `wrangler secret put AI_PROVIDER`. **Do NOT add `AI_PROVIDER` to `wrangler.jsonc`'s `vars`** — Wrangler treats `vars` and `secrets` as the same namespace at deploy time, so a placeholder var (even `""`) would silently overwrite the secret on every `wrangler deploy`. The reader uses an index access on `unknown`, so the binding doesn't need to appear in `worker-configuration.d.ts` to compile.

`wrangler.jsonc` sets `"keep_vars": true` so deploys preserve out-of-config bindings; without it, `wrangler deploy` does a destructive sync of the bindings namespace and wipes any secret you set with `wrangler secret put`. Same flag protects `BETTER_AUTH_SECRET`, `GITHUB_CLIENT_*`, `GOOGLE_CLIENT_*`, `APPLE_*`, and `AI_PROVIDER`.

### AI provider architecture

`src/lib/ai-provider/provider.ts` defines the `AiProviderAdapter` interface.
`OpenRouterProvider`, `CloudflareProvider`, and `CustomProvider` implement API-root validation,
authentication, chat-model creation, model discovery and billing.
One exhaustive, typed registry in `ai-provider/index.ts` selects the implementation.
The `ai-config.ts` reader validates the common configuration shape and modes;
`ai-providers.ts` provides the application-facing model/dispatch helpers. Neither
contains provider-specific protocol branches.

Provider instances are stateless. Validated bindings, receipts and model-price
lookups are passed per call, so credentials and request data stay isolated. The
adapters have no Worker storage dependencies and also work in the Node pricing CLI.
Shared OpenAI-compatible token/metadata handling stays in `compatible-chat.ts`;
OpenRouter reasoning preservation and Cloudflare price formats have separate modules.

To add a provider, extend `AiProviderSchema` in `ai-provider/types.ts`, implement
`AiProviderAdapter`, and register it in `ai-provider/index.ts`. Add protocol and
billing contract tests. Price synchronization is an optional `modelPrices`
capability, so providers that report actual costs do not need a catalog source.
Pricing is part of this module and the adapter contract. The internal `pricing/`
directory contains price schemas, pure calculations, synchronization and storage;
`pricing/sync.ts` combines configured-target selection with source fetching.
Shared bounded response reading lives in `http.ts` and has no pricing dependency.

### AI usage cost calculation

`src/lib/ai-provider/usage-cost.ts` provides the shared `resolveUsageCost` entry
point for Agent receipts: provider selection, token validation, cost
resolution and unknown-cost audit metadata. `AiProviderAdapter` directly defines
cost resolution and optional model-price synchronization. `usage-receipt.ts`
adapts receipt metadata, and `pricing/calculate.ts` validates tokens and calculates
costs independently of provider names. Agent settlement stays at its call site.

Billing follows the configured provider in every mode, including task agents,
subagents, context compaction and `/api/ai/test-model`:

- **OpenRouter:** use the actual `usage.cost` returned by the provider, including
  the final SSE usage chunk. No price lookup or synchronization is needed.
  [OpenRouter usage accounting](https://openrouter.ai/docs/cookbook/administration/usage-accounting)
  includes the serving endpoint's charges in this total. Do not add
  `cost_details.upstream_inference_cost` again. Missing, negative, nonnumeric or
  nonfinite costs fail settlement; explicit `0` is valid. There is no fallback
  to estimated prices or automatic generation lookup.
- **Cloudflare and `custom`:** calculate USD from actual token usage and stored model rates,
  including cache, reasoning and context tiers. The `custom` provider uses externally maintained
  `ai_models` rows keyed by `provider = 'custom'`, the configured model, and `source = 'custom'`.

Only configured Cloudflare models are synchronized hourly at minute 17 UTC, through
first-use lookup, or through the CLI below. Hosted models (`@cf/...`, `@hf/...`) use
Cloudflare's authenticated model-search API with `format=openrouter`, using the
account and API key from that mode's configuration. Cloudflare third-party models,
including GPT-4.1, use the public
[official model catalog](https://github.com/cloudflare/cloudflare-docs/tree/production/src/content/catalog-models).
Prices come only from the configured provider; there is no fallback catalog or manual price override.

The hourly run finishes every maintenance task and names the ones that failed: the
exception reads `Scheduled maintenance failed: <tasks>`, and each failure is logged
as a warning under the `maintenance` tag with its error. When Cloudflare stops listing
a configured hosted model, for example after its deprecation date, `model-prices` fails
every hour with `no exact model match` until `AI_PROVIDER` names a current model.
The `model-health` task sends one small request to each configured model, so an
outage, a revoked key or an exhausted quota fails the run too. See
[Admin alerts](#admin-alerts) for how these failures reach an admin.

PostgreSQL stores price history in **one table, `ai_models`**:

| Column | Meaning |
| --- | --- |
| `id` | Unique price record ID, retained as the usage pricing version |
| `provider`, `model` | Configured channel and model (`cloudflare` or `custom`), or `cloudflare` / `sandbox/basic` for shared Sandbox unit rates |
| `pricing` | Model prices in USD per million tokens, or `{ kind: "sandbox", rates }` in USD per resource-second |
| `source` | `cloudflare` for synchronized Cloudflare rates or `custom` for externally maintained rates |
| `fetched_at` | When the upstream lookup started |
| `created_at` | When this price version was inserted |

The latest record is selected by `created_at DESC, id DESC` using a matching index.
Sync compares normalized pricing with the latest row under a PostgreSQL transaction
lock. Identical model prices cause no row writes. A -> B -> A creates three historical
records, so the latest row always represents the latest observed price. OpenRouter
prices are no longer fetched or inserted; existing price history remains available
for audit. There is no full catalog bootstrap, current-version pointer,
synchronization-state table, or price cache. Disabling a Cloudflare model stops its
synchronization while retaining its existing history.

Cloudflare bills the requested product/model ID using its published rates. An
upstream version returned by inference is retained for audit and does not change
the price identity. Account free allowances and purchase fees are separate from
task-level inference costs.

Before Cloudflare or `custom` inference, the latest price row is checked; only
Cloudflare synchronizes a missing row on first lookup. Missing or invalid prices, or a failed
initial lookup, block inference with `billing_config_invalid` (HTTP 500 at API
entry points). Explicit zero prices are valid. OpenRouter skips this price check;
entitlement, quota and credit checks apply to every provider.
A failed refresh preserves existing rows. Existing audit rows and task costs are
not recalculated by migration or synchronization. `0001_ai_usage.sql` creates
`ai_models` directly. Existing completed development databases retain their price
history when draft migration markers are replaced.
Historical provider identities and price sources remain unchanged for audit. New
price rows use the configured provider as their source. Rows with a retired source
or obsolete format cannot price new calls; first-use lookup fetches a current
official version instead. New receipts require an explicit source, or `unknown`
when configuration cannot be resolved. Unsupported price fields are rejected;
context pricing uses explicit `tiers`. This cleanup requires no new DDL.

Synchronize Cloudflare prices to the target PostgreSQL database using the same
complete configuration as inference:

```sh
export DATABASE_URL='postgres://USER:PASSWORD@HOST:5432/DATABASE'
export AI_PROVIDER='{"low":{"provider":"cloudflare","model":"openai/gpt-4.1","baseUrl":"https://api.cloudflare.com/client/v4/accounts/YOUR_ACCOUNT_ID/ai","apiKey":"your-cloudflare-api-token"}}'
pnpm --dir apps/cloud db:migrate
pnpm --dir apps/cloud ai:pricing:sync
```

The CLI validates the complete `AI_PROVIDER` configuration, synchronizes configured
Cloudflare modes, and always synchronizes Sandbox resource quotes. With only
OpenRouter configured, it skips model catalogs and still updates Sandbox prices in
PostgreSQL. Cloudflare third-party catalogs are public; hosted
model prices require the configured token. Production mode reads environment
variables, and never loads `.dev.vars`. The database login must support
`SET ROLE liaoran_app`. Success is printed only after commit, including whether a
new version was inserted; failures exit nonzero. No `--force` flag is needed.

For local development:

```sh
pnpm --dir apps/cloud db:migrate:local
pnpm --dir apps/cloud ai:pricing:sync:local
```

`--local` reads provider settings from `wrangler.jsonc` and `.dev.vars`, with shell
environment variables taking precedence. Database selection still uses the
Hyperdrive local connection override or `HYPERDRIVE.localConnectionString`.
Existing Workers read the updated prices on their next lookup, without deployment.

Settlement records the configured channel/model pair. Input totals include cache
reads/writes; output totals include reasoning. The token price calculator separates
these categories before multiplication without rounding individual categories.
Unsupported extra charges or service tiers fail token price calculation.
OpenRouter's reported total already includes such charges. Invalid token breakdowns
fail settlement. Legacy token formats and embedded historical
prices remain readable.

With the default `AI_USAGE_DETAIL_MODE=all`, `ai_usage_costs` stores one cost detail
per Agent call with a receipt. `pricing.method` distinguishes `reported`
OpenRouter costs from `calculated` Cloudflare costs. Both retain tokens, total USD,
status, and request/provider metadata when supplied. Cloudflare calculations include
`ai_models.id` as their version, rates and a USD breakdown. OpenRouter uses
`version: null` and does not invent rates or a per-token cost breakdown. Existing
`status: calculated` continues to mean a known cost for either method; `unknown`
means settlement failed. Historical audit rows retain their original version
hashes and embedded prices.
Model and search details reference an `agent_task_id`; a run can have multiple calls.
Sandbox details belong to the user's container session and have no Agent Task owner.
The detail, run settlement and billing period totals commit together.
`cost_usd = 0` means a known zero cost; `NULL` plus `pricing.status = 'unknown'`
means unresolved cost. Unknown calls do not add invented dollars to task totals
or credit charges. Price lookup failures retain the available per-call token
breakdown, including cache reads/writes and reasoning, plus request/provider
metadata. Retained details remain available for investigation and later
explicit recalculation; automatic repricing is not implemented. Task and period totals
therefore sum the known costs and may be incomplete when calls cannot be priced.

Control new detail rows with `AI_USAGE_DETAIL_MODE`:

| Value | Details stored |
| --- | --- |
| `all` | All priced and unpriced model calls; the default while verifying billing. |
| `unpriced` | Only model calls with `pricing.status = 'unknown'`; successful model calculations, including known zero costs, are omitted. |
| `off` | No new model-call detail rows. |

For local development, set `AI_USAGE_DETAIL_MODE=unpriced` (or `off`) in
`apps/cloud/.dev.vars` and restart the Worker. For production, update the value
in `wrangler.jsonc` `vars` and deploy. Missing or invalid values use `all`.
All modes calculate costs and immediately update run settlement, credits
and period totals in one PostgreSQL transaction. With `off`, no new model-call `ai_usage_costs`
rows are inserted. A period summary is created on its first use. Existing details
remain stored. This covers agent steps, subagents, context compaction,
model-check requests, web searches and Sandbox runtime. Search and Sandbox billing records are always retained
in `ai_usage_costs` to make settlement idempotent, independently of the model
detail mode.
Switching back to `all` records subsequent calls, not earlier omitted details.
The setting does not suppress console output: `SQL_LOG=0` controls SQL traces,
while pricing warnings continue to report unknown costs even in `off` mode.

Cloudflare uses published model rates before account discounts or free allowances.
Missing/invalid usage, missing prices, observed nonstandard
service tiers, one-hour cache writes, provider-side iterations/tools, and separate
audio usage are recorded as unknown when their full cost cannot be calculated.
Cloudflare's account-level free Neuron allowance is not allocated to calls.

`AI_CREDIT_RULES_JSON.costMultiplier` controls the margin applied when converting
cost to credits. Wrangler currently configures **1.2**: a $0.01 model cost consumes
$0.012 of credit allowance. This is a 20% markup on model cost. The raw values in
`ai_usage_costs.cost_usd`, `agent_tasks.total_cost`, and `usage_periods.ai_cost`
remain unchanged; `credits_charged` / `ai_credits_used` record the customer charge.
The multiplier must be finite and at least 1. Older configurations that omit it
retain a multiplier of 1. Apply the multiplier before the existing minimum charge
and cumulative rounding; known zero and unresolved costs do not add charges.
Custom credit-rule configurations must remove the obsolete `fallbackUsdPer1KTokens`
key. Credits are calculated from model costs using these three settings:

```json
{
  "costMultiplier": 1.2,
  "minimumUsdPerRun": 0,
  "roundingDecimalPlaces": 6
}
```

Every completed provider response is charged in `onStepFinish`, including tool-call
steps, subagents, context compaction and model checks. Streaming responses need their
final usage before they can be charged. Task/turn completion changes lifecycle state;
`GET /billing/usage` reads the AI totals and refreshes workspace storage usage without
charging AI credits. There is no runtime settlement sweep or watermark comparison.

Each task freezes `agent_tasks.credit_multiplier` on its first recorded response.
Each response increments `total_*` and `settled_*` by its tokens and model cost,
and updates both `usage_updated_at` and `usage_settled_at` in the same transaction
as the period totals and optional details. `settled_cost` stores the cumulative
model cost already processed by billing. Multiplying it by the task's markup and
applying the minimum and rounding rules gives the cumulative customer charge.
Only the positive difference from `credits_charged` is charged to the period,
so many tiny calls do not each incur a separate rounding surcharge. For new tasks,
`total_*` and `settled_*` advance together; historical differences are not backfilled
or charged automatically. These fields remain available for checking the totals.
`ai_run_count` counts responses that add a positive charge in that period. Calls
absorbed by cumulative rounding or the existing minimum do not add to this counter.
Task `turn_count` remains a lifecycle counter.
Stored amounts remain USD-equivalent; multiplying by 100 and displaying whole Credits
is a UI conversion only.

Each completed response is recorded once by its `onStepFinish` callback. There is
no call-ID deduplication or automatic billing retry: explicitly replaying a usage
write adds its usage again. The tenant transaction lock prevents concurrent writes
from losing increments; all task/period/detail changes commit or roll back together.
Database failures propagate and log the available usage for investigation. A lost
commit acknowledgement is not retried automatically because its outcome is unknown.
If a response cannot be priced, its usage is recorded according to the detail mode
and then the step fails with `billing_config_invalid`; the run does not complete
successfully. Retained unknown costs require explicit reconciliation. Disabling
per-call details does not disable either pricing check.

### Agent web search

`web_search` uses [Cloudflare Web Search API](https://developers.cloudflare.com/web-search/how-to-use/)
through the Workers AI `AI` binding and the `default` AI Gateway. The provider is
fixed to `ceramic`; Agents can choose the query and 1–10 results, with 5 by default.
The model provider in `AI_PROVIDER` is independent of the search provider.

The `AI` binding is declared in `wrangler.jsonc`; no search-provider secret is
required. Fund the Cloudflare account's AI Gateway balance, or configure a Ceramic
provider key on the gateway. Local searches use the remote binding and are billed
to the Cloudflare account used by Wrangler. Enable `web_search` in the Agent's tools.
Missing bindings and upstream errors return a tool error without a search charge.

Each successful search, including a response with no matches, costs $0.00025
($0.25 per 1,000 requests, per [Cloudflare's provider pricing](https://developers.cloudflare.com/web-search/providers/)).
The cost is recorded on the current Agent Run and billing period, then converted
into Credits using that run's multiplier and cumulative rounding. With the current
1.2 multiplier, a search adds $0.0003 in Credits before cumulative rounding. Search
calls add no model tokens or AI run count. Parent and sub-agent searches use the
same run ledger. Reading search results in a later model step remains ordinary
model-token usage.

Search costs reuse `ai_usage_costs`. The row ID includes the Cloudflare request
ID; its insertion, run totals and period charges commit in one transaction, so
repeated receipts do not charge twice. Search records include the provider,
request ID, request count, unit price and cost, and remain stored even when model
usage details are set to `off` or `unpriced`. No database migration is required.
Only successfully parsed responses are charged; transport and provider errors
have no application charge. There are no automatic search retries.

Search returns titles, URLs and bounded snippets. Use `fetch_url` to read a page,
or the browser tool when it requires JavaScript or interaction.

### Sandbox billing

In **Settings → Sandbox → Sandbox size**, owners and editors of a space with
Sandbox access can choose Mini (`lite`), Small (`basic`), Medium (`standard-1`),
Large (`standard-2`), X-Large (`standard-3`) or XX-Large (`standard-4`).
Each size uses the CPU and memory of the corresponding [Cloudflare instance type](https://developers.cloudflare.com/containers/platform/limits/)
and a 20 GB disk (`diskMb: 20000`). The default is `basic` with 0.25 vCPU and
1 GiB of memory. The synchronized workspace, dependencies, caches and temporary
files share the disk. The workspace storage quota is independent of this capacity.

Choose a size before the first launch or wait for the sandbox to stop.
Stopping interrupts running commands and terminals across the space.
The preference belongs to the space and survives container deletion. The next
start uses the selected size and 20 GB disk, including when restoring a snapshot.
Existing sessions keep their original disk until stopped. Usage recorded before
disk sizes were stored keeps the original Cloudflare disk for that tier.
Sessions without a recorded tier use `standard-2` with a 12 GB disk.

Send `POST /api/sandbox/performance` with `{"instanceType":"standard-3"}` to
change the preference. A starting, running or stopping sandbox returns HTTP
409 (`sandbox_not_stopped`), as does an unavailable runtime status.
`GET /api/sandbox` returns the saved `instanceType` and the running container's
`activeInstanceType` and `activeDiskGb`. Both active fields are null while stopped.

Sandbox runtime consumes the same plan allowance and purchased Credits as AI and
search. The shared container is metered once per space, including overlapping Agent
commands, background services, terminal sessions and idle runtime. Failed commands
still consume resources. Billing checkpoints run every minute; stopping settles
the remaining partial interval. Insufficient Credits block startup and stop an
already running container at the next checkpoint, after saving its workspace.
Settlement failures also stop compute and retain pending charges for retry.
Idle containers stop after ten minutes; active commands and terminals stay active.

Files in `/workspace` are synchronized between the stored workspace and the
container, except the paths in `SANDBOX_LOCAL_PATHS`
(`src/agent/sandbox/staging.ts`), which stay on the container's disk. A path
belongs on that list only when all of these hold:

- a tool can rebuild it from files that are synchronized, such as a lockfile;
- nobody needs to open, attach or share it from the app, because local paths
  are invisible to the file tools;
- its name belongs to one tool, so it cannot hide a folder a person created.

Dependency trees, package stores and tool caches meet all three. Source,
manifests, lockfiles, configuration and anything an agent produces for a
person stay synchronized, including generic output folders such as `dist`,
`build` and `out`. Local paths survive a stop through the dependency backup and
are lost when that backup expires or the container is replaced without it.

All instance sizes use the same [resource rates](https://developers.cloudflare.com/containers/platform/pricing/)
of $0.000020 per vCPU-second, $0.0000025 per GiB-second of memory and $0.00000007
per GB-second of disk. The meter reads the container's cgroup CPU counter when
available and otherwise estimates 10% of allocated CPU. Memory and disk charges
use the size allocated for the observed running time. The active Sandbox
Durable Object is estimated at 0.128 GB using
[DO duration pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)
of $12.50/million GB-seconds. These are estimates before shared account allowances;
network, backups and other infrastructure costs are excluded.

The existing hourly Worker cron refreshes Sandbox quotes independently of model
pricing. It reads the Containers pricing table and Durable Objects compute table
from the official `cloudflare/cloudflare-docs` production sources. Downloads are
bounded and timed out; missing, ambiguous or changed units fail validation and
leave the last valid quote available. Failures are logged under `sandbox-pricing`.

Sandbox quotes reuse `ai_models` with provider `cloudflare`, model `sandbox/basic`
and `pricing.kind = 'sandbox'`. Each receipt records the actual instance type
as `sandbox/<instanceType>`. The existing price repository and index handle
versioning and lookups; resource rates remain separate from token units in JSON.
Changed rates append a version; unchanged Sandbox rates only update `fetched_at`.
A transaction lock and source-fetch timestamps prevent duplicate or out-of-order
updates. An empty Sandbox catalog is initialized on first use; if the source is
unavailable, the existing November 12, 2026 quote remains available as the baseline.
Each billing interval persists its instance type, disk capacity, quote version and rates
before settlement. Updated quotes apply from the next interval.
Pending retries, partial stop charges and historical receipts keep their
original quote. Older persisted intervals without a snapshot retain the original
fixed rates. Neither periodic updates nor deployment reprice historical usage.

Costs use the existing credit multiplier and cumulative rounding per container
session, without the model per-run minimum. With the configured 1.3 multiplier,
one hour on `basic` at 10% CPU costs about 2.81 displayed Credits.
The UI displays 100 Credits per dollar.

`ai_usage_costs` retains `pricing.kind = 'sandbox'`, `method = 'estimated'`, resource
quantities, rates, CPU measurement source, session ID, interval and Credits charged,
even with model details disabled. Consecutive intervals from the same session
accumulate on one receipt while the instance type, billing period and quote stay the same.
The receipt and period/purchased credit updates commit together at each checkpoint,
preventing duplicate charges after retries.
Sandbox adds no model tokens or AI run count. Apply migration
`0009_sandbox_usage` before deploying; it permits Sandbox receipts without a task
owner and grants updates only to `ai_models.fetched_at`
for Sandbox refresh timestamps. It creates no price or usage tables.

Local development does not invoke Worker Cron Triggers automatically. Initialize
or refresh local prices with `pnpm --dir apps/cloud ai:pricing:sync:local`; this
updates Sandbox quotes even when every configured model uses OpenRouter.

### Plan changes

One rule applies wherever a customer pays. It follows Claude's own Pro and Max plans.

- A move to a higher plan applies at once, and the customer keeps the value of the time already paid for.
- A move to a lower plan is not refunded. The customer keeps the higher plan until the paid period ends, and the lower plan starts at that renewal.

| Change | Web (Stripe) | iPhone (App Store) | Android (Google Play) |
| --- | --- | --- | --- |
| Higher plan | At once; Stripe invoices the prorated difference | At once; Apple refunds the unused part of the old plan | At once; Google charges the full new price and turns the unused value into extra days |
| Lower plan | At the next renewal, no refund | At the next renewal, no refund | At the next renewal, no refund |
| Monthly to yearly, same plan | At once; the portal delays only changes that decrease cost or shorten the billing period | At the next renewal | At once, charged like a higher plan |
| Yearly to monthly, same plan | At the next renewal | At the next renewal | The paid year stays; the monthly price starts at the next renewal |

What decides it: on the web, the customer portal settings in step 2 of [Stripe billing](#stripe-billing); on Android, the replacement mode the app sends with the purchase; on iPhone, Apple, from the products' levels in the subscription group. A plan's monthly and yearly App Store products share one level, as Apple advises for equal content, so Apple holds a switch between them until the renewal in both directions. That is the one case where the stores differ.

`resolvePlanAction` (`packages/shared/src/billing/plan-actions.ts`) chooses the Play replacement mode, and the mobile app passes it to RevenueCat with the purchase:

| Change on Android | Mode | Result |
| --- | --- | --- |
| Higher plan, or monthly to yearly on the same plan | `CHARGE_FULL_PRICE` | The new product starts at once at its full price; the unused value becomes extra days before the next renewal |
| Lower plan | `DEFERRED` | The current plan stays until the paid period ends; the new product starts and is charged then |
| Yearly to monthly on the same plan | `WITHOUT_PRORATION` | The paid year stays; the monthly price is charged from the next renewal |

Each plan is one Play subscription with a monthly and a yearly base plan. Google accepts only `CHARGE_FULL_PRICE` and `WITHOUT_PRORATION` for a switch between base plans of one subscription and fails the purchase for any other mode, so keep a billing-cycle switch on those two. `CHARGE_PRORATED_PRICE` is valid only when the price per unit of time rises. `DEFERRED` needs Google's real-time developer notifications connected in RevenueCat (step 10 of [RevenueCat mobile billing](#revenuecat-mobile-billing)).

A change that waits for the renewal leaves the plan in `billing_subscriptions` as it is until the provider reports the new one.

- **Stripe.** Stripe holds the change in a subscription schedule. Each sync reads the schedule's next phase and stores its Price lookup key in `billing_subscriptions.pending_product_id`. Both billing pages then show the plan and billing cycle that follow the renewal under **After renewal**, and offer **Keep current plan** in place of Change plan and Cancel subscription, because Stripe's portal does not update or cancel a subscription while a change is scheduled. When the scheduled Price is not one of the configured lookup keys, the **After renewal** line is absent and **Keep current plan** is still offered. The button calls `POST /api/billing/stripe/keep-plan`, which releases the schedule and syncs, so the subscription renews unchanged and the usual buttons return.
- **App Store and Google Play.** The mobile app says once, right after the store confirms the change, that it takes effect when the period ends. RevenueCat's v1 subscriber data does not report a pending product change, so when `REVENUECAT_V2_SECRET_API_KEY` is set, each RevenueCat sync also lists the customer's subscriptions through API v2 and stores the store identifier of `pending_changes.product` in `pending_product_id`. When the billing page is read, the Worker names that product's plan and billing cycle from the project's entitlements and their products, which it also reads through API v2 and keeps for ten minutes, and both billing pages show it under **After renewal**. Without the key, or when a lookup fails (logged as `store state lookup failed` or `store product catalog lookup failed`), the line is absent and the plan sync is unaffected. While a Google Play change waits, RevenueCat's v1 data marks the current product as unsubscribed; a subscription with a pending product is stored as renewing, so the billing pages show **Renews on** and **After renewal**, and without the key they show it as ending. The customer undoes a store change in the store's own subscription settings.

#### Credit period

Plan Credits reset with the plan. Each time `resolveUserEntitlement` is read it moves the account's credit period (`user_entitlements.current_period_start` and `current_period_end`) to the paid plan's billing period, so **Renews on** and the **resets** date on the Credits line are the same day. The backoffice user page shows it as **Usage period**. No migration is involved: existing `usage_periods` rows stay as they are, and an account that already has a paid plan when this is deployed moves to the plan's period, with a new allowance, the first time it is read.

- **Longer than a month.** A plan billed for more than a month, such as a yearly plan, gets one month of Credits at a time. The period restarts every month on the plan's billing day, and the last one ends with the plan. The number of periods is the plan period's length rounded to whole months, so a remainder shorter than half a month, such as the days Google Play adds on an upgrade, lengthens the last period, and a longer remainder is a period of its own.
- **Plan changes.** On the web a higher plan keeps the billing period, so the usage already counted stays and the allowance rises. In a store a higher plan starts a new billing period, and with it a new credit period. A lower plan starts at the renewal with a new credit period.
- **Grace period.** A store plan in its grace period keeps the credit period it had, and the pages show the end of the grace period as its end. New Credits start when the store reports the payment.
- **After a paid period ends.** Until the provider reports a renewal, a grace period or the end of the plan, the credit period stays as it was, for at most a day. Only then does a free period start.
- **No paid plan.** The period repeats monthly from where the last one ended. A plan grant from the backoffice does not change it.
- **Stripe renewals.** Stripe opens the next billing period when it creates the renewal invoice and charges the card about an hour later. During that hour the new month's Credits are already available. If the charge fails the subscription becomes `past_due` and the account is on Free.

A credit period is known by its start. Once it has started, the dates stored for it stay as they were, in `user_entitlements` and in the `usage_periods` row they key, so a provider that later moves the end of that period, as RevenueCat does for a Google Play renewal it has not confirmed yet, starts no new allowance. The resolved entitlement carries both: `period` is the stored pair that keys the usage row, and `currentPeriodEnd` is the end the plan reports now, which the pages show. The stored period only moves on subscription rows read in the same transaction, never on a caller's earlier copy. A charge that settles after its period ended goes to the period that covers its time, or else to the latest one that started before it.

### Stripe billing

Paid billing uses Stripe Checkout for plan upgrades and Stripe Billing Portal for customer self-service. Each account has one Stripe Customer, created before its first subscription checkout and stored in `user_entitlements.stripe_customer_id`. A signed webhook tells the Worker that a customer changed; the Worker then lists that customer's subscriptions from Stripe and stores one row per subscription in `billing_subscriptions`. The plan is derived from those rows on every read, together with any administrative grant in `user_entitlements.override_json`.

1. In Stripe, create one recurring Price for each paid plan interval and set the Price lookup keys to match `STRIPE_PRICE_LOOKUP_KEYS_JSON` (`liaoran_pro_monthly`, `liaoran_pro_yearly`, `liaoran_max_monthly`, and `liaoran_max_yearly` by default). Keep these lookup keys stable; the Worker resolves the active Price at checkout time, and reads a subscription's plan and billing interval from its Price lookup key. The billing page shows the billing cycle, Monthly or Yearly, for a Stripe subscription whose Price has one of these keys. For a store subscription the Worker reports no interval, because RevenueCat's subscriber data does not state the billing period; the mobile app takes it from the store product the customer bought, when that product is in the current offering.
2. In **Settings → Billing → Customer portal**, turn on *Switch plan* and add the Pro and Max products with all four Prices, and keep *Cancel subscription* on. For the rule in [Plan changes](#plan-changes), under *When changes take effect* keep changes that add or increase cost on *Apply immediately* and set changes that only decrease cost, and changes that only shorten the billing period, to *Apply at the end of the billing period*; under *How changes are billed* choose *Prorate charges and credits* with *Invoice immediately*. Stripe delays a yearly-to-monthly switch only when both Prices belong to the same Product, so keep a plan's monthly and yearly Prices on one Product. Stripe keeps a separate portal configuration for live mode and for each sandbox, so repeat this in each. Portal sessions will return to `STRIPE_PORTAL_RETURN_URL`.
3. In **Settings → Checkout and Payment Links**, turn on *Limit customers to one subscription*. Stripe then sends a customer who already subscribes to the portal instead of charging twice. The Worker also expires a customer's earlier open subscription Checkout Sessions whenever a new one starts.
4. Register the webhook endpoint at `${BETTER_AUTH_URL}/api/billing/stripe/webhook` and subscribe only to the events listed below.
5. Copy the endpoint signing secret (`whsec_...`) into `STRIPE_WEBHOOK_SECRET`. Set `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` in dev via `.dev.vars`; set them in production with `wrangler secret put`.
6. Keep price lookup keys and success/cancel/portal return URLs in `wrangler.jsonc` vars unless deploying a different environment.

Checkout and Portal remain unavailable in `/api/billing/usage` until all required Stripe config is present. This prevents a user from starting a paid checkout path that cannot be reconciled by webhook.

#### Stripe portal pages

A subscriber's buttons on the billing page send the chosen action to `POST /api/billing/portal`, and the Worker opens the portal page for that action, so the customer does not choose again inside Stripe.

| Button | Where it is | Request body | Portal page |
| --- | --- | --- | --- |
| Upgrade, Downgrade | Another plan's card in the plan list | `{"flow":"update","plan":"max","interval":"yearly"}` | Confirmation of the switch to that plan at the billing cycle selected above the cards |
| Switch to monthly, Switch to yearly | The current plan's card in the plan list, when the other billing cycle is selected | `{"flow":"update","plan":"pro","interval":"yearly"}` | Confirmation of the same plan on the other billing cycle |
| Cancel subscription | Plan summary card at the top of the page | `{"flow":"cancel"}` | Cancellation of the subscription |
| Resume subscription, Payment & invoices | Plan summary card at the top of the page | none | Portal home, with payment methods and invoices |
| Keep current plan | Plan summary card, while a plan change is scheduled | none, sent to `POST /api/billing/stripe/keep-plan` | No portal page; the Worker releases the schedule |

The cards in the plan list never carry Cancel or Resume. While a Stripe cancellation is scheduled, the page offers Resume and hides Change plan. While a plan change is scheduled, it offers Keep current plan and hides Change plan and Cancel subscription (see [Plan changes](#plan-changes)). On web the plan list is open while the address carries `plans=open`, so **Upgrade now** elsewhere in the app links to `/settings/billing?plans=open`.

Stripe has no portal page for resuming a subscription, so that button opens the home page, where the customer can renew it. The Worker also opens the home page when the customer does not have exactly one active subscription, and when Stripe answers the page request with HTTP 400. The log line `Stripe portal flow unavailable` then gives Stripe's reason. Stripe requires the target Price to be in the portal's product list (step 2 above), so check that first.

#### Stripe webhook events

In Stripe Dashboard, open **Developers → Webhooks → Add endpoint**, set the endpoint URL to `${BETTER_AUTH_URL}/api/billing/stripe/webhook`, then choose these snapshot events. The endpoint rejects thin events (the `v1.`-prefixed types) with HTTP 400.

| Event                           | Why Liaoran needs it                                                                                                                                                             |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checkout.session.completed`    | Syncs the session's customer so the paid plan is visible immediately. A customer the Worker has not stored yet is linked through `client_reference_id`. Paid credit top-up sessions (`mode=payment`) grant purchased credits. |
| `checkout.session.async_payment_succeeded` | Grants purchased credits for top-up sessions whose payment method settles after Checkout completes. |
| `checkout.session.async_payment_failed` | Records failed top-ups without granting Credits. |
| `checkout.session.expired` | Records expired checkout sessions without granting Credits. |
| `refund.created`, `refund.updated`, `refund.failed`, `charge.refunded` | Reconciles the latest refund state and reverses or restores the purchased balance exactly once. |
| `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed` | Reverses disputed purchases and restores the balance if a dispute is won. |
| `customer.subscription.created` | Syncs the customer after Checkout or a Stripe-side admin action creates a subscription.                                                                                          |
| `customer.subscription.updated` | Syncs the customer after renewals, plan changes, trial/grace/status changes, cancellation-at-period-end changes, and billing-period changes.                                     |
| `customer.subscription.deleted` | Syncs the customer after cancellation or expiry so the plan falls back to the best remaining active subscription or Free.                                                        |
| `invoice.paid` | Syncs the customer after an invoice is paid so the payment is recorded in the subscription payment history. Stripe collects a renewal about an hour after the new period starts, and sends no subscription event at that point. |

Subscription events and `invoice.paid` are signals: the handler ignores the event payload and refetches the customer's subscriptions, so retries and out-of-order deliveries converge on the current state. Do not add other `invoice.*`, `payment_intent.*`, or `charge.*` events for now. The Worker ignores unknown event types, so extra events only add noise. Add new Stripe events only when `processStripeWebhookEvent` has explicit handling for them.

For local testing, the Stripe CLI stands in for the registered endpoint:

```bash
pnpm --dir apps/cloud stripe:listen
```

The script forwards the snapshot events in the table above, and nothing else, to `http://localhost:8787/api/billing/stripe/webhook`, so the local Worker receives what the registered endpoint receives. Change the table and the script's `--events` list together. Copy the printed `whsec_...` value into `apps/cloud/.dev.vars` as `STRIPE_WEBHOOK_SECRET`. When a delivery returns HTTP 400, the Worker log line `rejected Stripe webhook` gives the reason.

The billing page also calls `POST /api/billing/stripe/sync` when the customer comes back from Stripe Checkout or the portal, so a purchase, plan change or cancellation shows without waiting for the webhook. The web page syncs when it loads after leaving for Stripe in the same tab (a `sessionStorage` flag) or with `checkout=success` in the address, which it then removes; the mobile app syncs when it returns to the foreground.

#### Custom Credit top-ups

The web billing usage page accepts USD $5–$1,000 in exact cents. USD $1 buys 100 displayed Credits; accounting continues to use USD-equivalent units. Purchases are available on every plan and do not change subscription features. Mobile displays the same balance without a checkout entry.

Apply PostgreSQL migration `0006_credits` **before** deploying this feature. It creates tenant wallets and top-up orders together. The wallet holds the balance, each top-up order holds its purchase, refund and dispute state, and each usage period totals the purchased Credits it consumed; `0012_billing_lifecycles` removes the per-change credit ledger that `0006_credits` also created. Orders, wallet changes and usage debits use the tenant transaction lock; payment callbacks and return-page reconciliation share the same idempotent settlement.

Plan allowance is consumed first. Purchased Credits never expire. Refunds and monetary disputes reverse the purchased balance automatically; a negative balance prevents new AI executions until another purchase repays the debt. Failed refunds and won disputes restore their reversed amount. Normal AI usage remains capped at the available purchased balance.

With Stripe test keys, test a $5.25 purchase through the usage page and confirm 525 Credits arrive only after payment verification. Replay the webhook and reload the return URL to confirm no duplicate grant. Test a partial refund, a full refund after spending, and a dispute with a won outcome. Confirm failed/cancelled payment attempts grant nothing, and purchased Credits remain after a plan renewal. These checks require a configured Stripe test account; the automated route tests use provider mocks and a disposable PostgreSQL database.

#### Subscription payment history

Every subscription sync also records the payments it can see in `billing_subscription_payments`, one row per store transaction or Stripe invoice: the product, the paid period, the amount and currency the customer paid, the environment, and for store purchases the store and a refund time. The backoffice user page lists them under **Subscription history**, with a total per environment and currency that leaves out refunded payments.

- **Store purchases.** RevenueCat's v1 subscriber data shows the latest transaction of each product at its store price, so without `REVENUECAT_V2_SECRET_API_KEY` a period is recorded only when a sync runs during it, and a payment that an App Store upgrade cut short stays at its full price although Apple refunds the unused part. With the key, each sync also lists the transactions of the customer's ten most recent subscriptions through API v2 (up to 100 each) and records every one at the gross revenue RevenueCat reports in the customer's currency, or in USD when it reports no local amount. That fills in periods no sync saw and lowers a payment cut short by an upgrade to the amount RevenueCat prorates for it. Refund marks still come from the v1 data. Transactions older than those lists are not backfilled.
- **Stripe.** Each sync lists the customer's paid invoices (the newest 100) and records every subscription invoice with the amount Stripe collected (`amount_paid`), the period its charged lines cover and the Price lookup key of its largest charged line. An invoice that account credit settled, such as a plan change paid from the customer's balance, is recorded with 0 because nothing was charged; its credit is not a refund and is not recorded. Register `invoice.paid` so a renewal is recorded when Stripe collects it; without the event it is recorded at the next sync. A failed invoice lookup is logged as `Stripe invoices were not read` and does not block the plan update. Refunds of subscription invoices are not marked.

A payment keeps the account that first recorded it. A failed write to this table is logged as `subscription payments were not recorded` and does not block the plan update.

#### Billing deployment checklist

Apply migration `0012_billing_lifecycles` and deploy the billing Worker together. It adds `user_entitlements.stripe_customer_id` and the subscription columns `store`, `cancel_at_period_end`, `lifetime` and `reconciled_at`, and backfills the customer, store and cancellation state from existing subscription rows. It also drops `user_entitlements.plan`, the `billing_provider_events`, `ai_decisions` and `credit_transactions` tables, `ai_usage_costs.decision_id` together with the cost details only a decision owned, and the `usage_periods.ai_decision_*` columns. The previous Worker still reads and writes these, so billing and AI usage accounting fail between the migration and the deploy.

Migration `0013_subscription_payments` only adds the `billing_subscription_payments` table, and `0014_subscription_pending_change` only adds the nullable column `billing_subscriptions.pending_product_id`. Apply both before deploying. The column is part of every subscription write, so a Worker that runs without it cannot sync subscriptions or load the billing page.

Provider subscription dates determine paid access. Existing usage windows retain their recorded dates, and later windows advance monthly. The hourly Worker reconciles active subscriptions near their recorded expiry.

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

# 3. Initialize or upgrade PostgreSQL (DATABASE_URL must be set).
pnpm --dir apps/cloud db:migrate

pnpm --dir apps/cloud run deploy:full
```

After deploy:

1. Open the billing page with a real account and confirm `/api/billing/usage` returns `billing.checkoutAvailable: true`.
2. Start a test-mode Checkout for Pro or Max. The Worker should create the Checkout Session with the user's id as `client_reference_id`.
3. Complete the Checkout and confirm the Stripe webhook returns HTTP 200.
4. Confirm `billing_subscriptions` has a Stripe row for the user with `provider_customer_id`, `provider_subscription_id`, `provider_product_id`, `plan`, `status`, and `environment`.
5. Confirm the user's `user_entitlements.stripe_customer_id` is the Stripe customer and `/api/billing/usage` reports the paid plan.
6. Resend the event from the Stripe Dashboard and confirm it returns HTTP 200 and leaves a single subscription row.
7. Reload the billing page and confirm the Payment & invoices button appears once `stripe_customer_id` is set.

If Stripe config is missing or incomplete, checkout and portal actions stay
disabled instead of exposing a broken upgrade path.

### RevenueCat mobile billing

Mobile billing uses RevenueCat for App Store and Play Billing purchases. RevenueCat validates store receipts and sends webhook events. Each RevenueCat sync writes one current snapshot row into `billing_subscriptions` with `provider = "revenuecat"` and `provider_subscription_id = <liaoran user id>`, including the store and whether the subscription will renew. The plan is derived from subscription rows on every read.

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
     - `liaoran_max_monthly_v2` -> `liaoran_max` (current); retain `liaoran_max_monthly` for legacy purchases
     - `liaoran_max_yearly_v2` -> `liaoran_max` (current); retain `liaoran_max_yearly` for legacy purchases
   - Google Play products/base plans:
     - `liaoran_pro:monthly-auto` -> `liaoran_pro`
     - `liaoran_pro:yearly-auto` -> `liaoran_pro`
     - `liaoran_max:monthly-auto` -> `liaoran_max`
     - `liaoran_max:yearly-auto` -> `liaoran_max`
5. Create the default offering with four custom packages. The package identifiers are the stable IDs used by the mobile code; each package maps to equivalent iOS and Android store products in RevenueCat:
   - `liaoran_pro_monthly`: iOS `liaoran_pro_monthly`, Android `liaoran_pro:monthly-auto`
   - `liaoran_pro_yearly`: iOS `liaoran_pro_yearly`, Android `liaoran_pro:yearly-auto`
   - `liaoran_max_monthly`: iOS `liaoran_max_monthly_v2`, Android `liaoran_max:monthly-auto`
   - `liaoran_max_yearly`: iOS `liaoran_max_yearly_v2`, Android `liaoran_max:yearly-auto`

   The App Store products share subscription group `22147647` (`Liaoran Membership`): Max monthly/yearly are level 1 and Pro monthly/yearly are level 2. Retired Max products in group `22147790` are removed from sale but keep their entitlement associations. The Worker resolves plans from entitlement IDs, so new store product IDs require no change to `REVENUECAT_ENTITLEMENT_PLAN_KEYS_JSON`. See the mobile README for the 2026-11-16 migration and remaining release checks.

   Liaoran renders its own Pro/Max monthly/yearly purchase buttons, so RevenueCat Paywalls are not required. Do not use the Google Play `product:base-plan` strings as package identifiers in code; they belong in the RevenueCat Offering's product mapping and in RevenueCat subscriber snapshots.

6. Set the Worker vars:
   - `REVENUECAT_ENTITLEMENT_PLAN_KEYS_JSON={"liaoran_pro":"pro","liaoran_max":"max"}`
   - `REVENUECAT_IOS_PUBLIC_API_KEY=appl_...`
   - `REVENUECAT_ANDROID_PUBLIC_API_KEY=goog_...`
   - For local development, set `REVENUECAT_TEST_PUBLIC_API_KEY` to your Test Store SDK key.
   - Local diagnostics only: `REVENUECAT_DEBUG=1`
7. Create a RevenueCat v1 secret API key and set it as `REVENUECAT_SECRET_API_KEY`.
8. Optional, to show a plan change that waits for the renewal and to record the amount of each store payment: in RevenueCat **Project settings → API keys**, select **+ New**, choose version **V2**, grant read access to Customer information and to Project configuration, and generate the key. Set it as `REVENUECAT_V2_SECRET_API_KEY`. The Worker finds the project from the key (`project_configuration:projects:read`), lists the customer's subscriptions and their transactions (`customer_information:subscriptions:read`) and reads which products each entitlement contains (`project_configuration:entitlements:read`, `project_configuration:products:read`). A v1 key does not work with API v2.
9. In RevenueCat **Integrations → Webhooks**, add `${BETTER_AUTH_URL}/api/billing/revenuecat/webhook`. Configure an Authorization header and copy the exact value into `REVENUECAT_WEBHOOK_AUTHORIZATION`. Send both sandbox and production events.
10. For Android, connect Google's real-time developer notifications. In RevenueCat, open the project's Google Play app settings and click **Connect to Google** below the service credentials, then copy the generated Pub/Sub topic ID. In Google Play Console, open **Monetize with Play → Monetization setup**, paste it as the *Topic name* under *Real-time developer notifications*, choose *Subscriptions, voided purchases, and all one-time products* as the notification content, save, and send a test notification. RevenueCat requires these notifications for a deferred plan change, which is how a move to a lower plan works on Android (see [Plan changes](#plan-changes)).

Sandbox purchases come from TestFlight, Google Play test tracks, the RevenueCat Test Store and App Review. RevenueCat decides whether they grant entitlements: **RevenueCat → Project settings → General → Sandbox Testing Access**. The Worker grants whatever entitlements RevenueCat reports and records the environment in `billing_subscriptions.environment`. For a production project, set *Allowed App User IDs only* and list the tester and store-review accounts, or select *Nobody* when sandbox access is unnecessary. Use a separate RevenueCat project for local Test Store development.

TestFlight renews every subscription daily and stops after six renewals, so use it for a final purchase and restore check. For renewal, expiry, upgrade and downgrade behaviour, use the RevenueCat Test Store locally, or a development build signed in with a Sandbox Apple Account, where the renewal rate is adjustable.

After webhook delivery, the Worker calls RevenueCat v1 `GET /subscribers/{app_user_id}` and grants access from `subscriber.entitlements` entries that match `REVENUECAT_ENTITLEMENT_PLAN_KEYS_JSON`. It does not derive entitlement state directly from each webhook event. A retried webhook repeats the same lookup, and an older lookup cannot replace a newer snapshot.

RevenueCat v2 API keys are useful for one-off project configuration audits, such as checking products, entitlements, offerings, or packages. Runtime subscriber sync intentionally stays on v1 because v1 returns the current entitlement map directly. The runtime uses of v2 are optional: the pending product change described in [Plan changes](#plan-changes) and the payment amounts described in [Subscription payment history](#subscription-payment-history).

Native purchases require an Expo development build or App Store / Play build. Expo Go can preview the screen, but it cannot complete real store purchases. RNW/web keeps using Stripe; RevenueCat Web Billing is intentionally not enabled here.

The mobile screen uses these SDK entry points:

- `Purchases.configure({ apiKey, appUserID })`, with `appUserID` set to the Liaoran user id returned by `/api/billing/revenuecat/config`.
- `Purchases.getOfferings()` plus `Purchases.purchasePackage(...)` for the selected custom package; entitlement truth comes from the Worker via `/api/billing/revenuecat/sync`.
- `Purchases.restorePurchases()` for restore.
- `RevenueCatUI.presentCustomerCenter()` for subscription management after a user has purchased or needs store-side subscription help.


#### Store reviewer sign-in

Configure dedicated reviewer accounts in the server-only
`APP_REVIEW_LOGIN_CODES_JSON` secret. Use lowercase email addresses as keys and
independently generated six-digit login codes as values. Store the addresses and
codes in Cloudflare secrets and the stores' private review instructions. Use
isolated demo accounts. The secret must be valid to enable reviewer login, and
accounts listed in `BACKOFFICE_ADMIN_EMAILS` use the regular sign-in flow.

Reviewers use the existing email sign-in form: request a code, then enter the
reusable code supplied in the store's private review information. No mailbox
access is required. A fresh challenge is still required for each sign-in;
challenges expire after ten minutes, permit three wrong attempts, and are
consumed after successful sign-in. Existing OTP send rate limits remain in
force. All other accounts keep random emailed codes. Review credentials are
not returned by `/api/auth-modes` or written to production OTP logs, and cannot
be used to reset passwords, verify email changes, or replace development login.

After sign-in, use the backoffice to grant each isolated demo account Max
feature access without adding a paid store subscription. Populate representative
sample content and verify each account can sign out and repeat sign-in before
saving credentials in App Store Connect and Google Play Console. Account
creation and production validation are separate from the local in-memory tests.

The focused checks run without starting a Worker runtime:
`node --test scripts/test/review-accounts.test.mjs` and `tsc --noEmit`.

#### RevenueCat deployment checklist

```bash
# Required server-side values.
pnpm --dir apps/cloud exec wrangler secret put REVENUECAT_SECRET_API_KEY
pnpm --dir apps/cloud exec wrangler secret put REVENUECAT_WEBHOOK_AUTHORIZATION

# Public SDK keys and mapping vars can be set in the Cloudflare dashboard
# or with wrangler vars. For local dev, put them in apps/cloud/.dev.vars.
# REVENUECAT_TEST_PUBLIC_API_KEY=
# REVENUECAT_IOS_PUBLIC_API_KEY=appl_...
# REVENUECAT_ANDROID_PUBLIC_API_KEY=goog_...
# REVENUECAT_ENTITLEMENT_PLAN_KEYS_JSON={"liaoran_pro":"pro","liaoran_max":"max"}
# REVENUECAT_DEBUG=1

# Optional: show a store plan change that waits for the renewal.
# pnpm --dir apps/cloud exec wrangler secret put REVENUECAT_V2_SECRET_API_KEY
```

After deploy:

1. Sign in on a native iOS/Android build and open Usage and Plan. `/api/billing/revenuecat/config` should return `available: true` for the platform.
2. Buy a sandbox Pro or Max monthly/yearly package from the native billing buttons. The app calls `/api/billing/revenuecat/sync` after purchase so the plan can update before the webhook arrives.
3. Confirm `billing_subscriptions` has a `revenuecat` row with `provider_customer_id`, `provider_subscription_id`, `provider_product_id`, `plan`, `status`, and `environment`. For a Google Play subscription `provider_product_id` includes the base plan, as in `liaoran_pro:monthly-auto`, which is how the store SDK names the product.
4. Confirm `/api/billing/usage` reports the purchased plan.
5. Trigger RevenueCat's test webhook or a sandbox renewal/cancellation and confirm `/api/billing/revenuecat/webhook` returns HTTP 200 and updates the `billing_subscriptions` row.

## Deploying to Cloudflare

### One-time setup per Cloudflare account

Create a PostgreSQL database, initialize it with `db:init`, and configure a
cache-disabled Hyperdrive connection. Set its ID in `wrangler.jsonc` under
`hyperdrive`. Production credentials belong in Hyperdrive, not source control.
Use the primary PostgreSQL endpoint for read-after-write consistency.

Create the R2 bucket for Sandbox backups if it does not exist. Workspace files
use the per-user Durable Object's native Computer filesystem. Upload limits are
configured per plan: Free 10 MB, Pro 100 MB, and Max unlimited per file. Cloudflare
request limits still apply. Total storage defaults to Computer's native capacity
of about 10 GB, shared with the Durable Object's metadata and other state.

```bash
pnpm --dir apps/cloud exec wrangler r2 bucket create liaoran-sandbox-backups
```

Set the `CLOUDFLARE_ACCOUNT_ID` environment variable for Wrangler and choose bucket names for the target account.
There is no D1 binding. Historical DO migration tags remain because the DO
classes still own coordination and agent/workspace storage.

### Deploy

Apply PostgreSQL migrations through `0011_organizations` before deploying the
Worker. Review the [organization migration requirements](./ORGANIZATIONS.md#migration-and-verification)
and the Durable Object migration tags in `wrangler.jsonc`. Keep existing tags
and persistent resources when updating the Worker.

Deploy the Worker and Web together, complete the Worker rollout, then release
RNW, iOS and Android clients. Older Workers ignore team selection, so do not
mix pre-team and team-aware Worker versions or roll back to a pre-team API
while team-aware clients are active.

Use `pnpm --dir apps/cloud run deploy` for routine Web and Worker releases,
including homepage changes. Wrangler reuses the Sandbox image from the active
deployment. Use `pnpm --dir apps/cloud run deploy:full` for a first deployment
or to publish changes to the Sandbox image or Container configuration.

```bash
export CLOUDFLARE_ACCOUNT_ID="your-account-id"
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
# With keep_vars=true, older deployments may retain the removed CF_ACCOUNT_ID
# binding. Delete that legacy variable once in the Cloudflare dashboard.
# Optional — only needed for the /backoffice operator UI and APIs.
pnpm --dir apps/cloud exec wrangler secret put BACKOFFICE_ADMIN_EMAILS
# Required for paid Stripe billing.
pnpm --dir apps/cloud exec wrangler secret put STRIPE_SECRET_KEY
pnpm --dir apps/cloud exec wrangler secret put STRIPE_WEBHOOK_SECRET
# Required for mobile App Store / Play Billing via RevenueCat.
pnpm --dir apps/cloud exec wrangler secret put REVENUECAT_SECRET_API_KEY
pnpm --dir apps/cloud exec wrangler secret put REVENUECAT_WEBHOOK_AUTHORIZATION

# inspect and apply PostgreSQL migrations; DATABASE_URL must be set
pnpm --dir apps/cloud db:migrate --status
pnpm --dir apps/cloud db:migrate

pnpm --dir apps/cloud run deploy:full
```

After the first deploy:

1. Set `BETTER_AUTH_URL` to your deployed origin, e.g. `https://liaoran.example.com`. No trailing slash.
2. In the GitHub OAuth app settings, register the production callback: `${BETTER_AUTH_URL}/api/auth/callback/github`.
3. If Google signin is on, add `${BETTER_AUTH_URL}/api/auth/callback/google` as an authorized redirect URI on the Google OAuth client and publish the consent screen (or keep yourself on the test-user list while unverified).
4. If Apple signin is on, create a Sign in with Apple Service ID, set its Return URL to `${BETTER_AUTH_URL}/api/auth/callback/apple`, and set `APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, and `APPLE_PRIVATE_KEY` Worker secrets. Keep `APPLE_CLIENT_ID` as the Service ID for web/RNW OAuth. If native iOS Apple signin is enabled, also set `APPLE_APP_BUNDLE_IDENTIFIER` to the app bundle id so native identity tokens pass audience validation. The Worker signs Apple's short-lived `client_secret` JWT at runtime and caches it in-memory. Apple requires an HTTPS return URL and does not accept localhost/plain-HTTP callbacks.
5. Hit `/api/auth/sign-up/email` (or your sign-in surface) to verify auth round-trips.

Provider callbacks stay on the Cloud Worker. For RNW, `https://m.liaoran.com/auth/callback` is only the app callback passed through Better-Auth after the provider flow completes; do not add it to Google, GitHub, or Apple provider callback settings.

### Admin alerts

When the hourly maintenance run fails, the Worker emails every address in
`BACKOFFICE_ADMIN_EMAILS` through the same sender as sign-in codes. The subject
names the failed tasks, for example
`[Liaoran alert] Scheduled maintenance failed: model-health`, and the body lists
each task's error. A configured model that stops answering fails `model-health`;
one that Cloudflare no longer lists fails `model-prices`.

Nothing needs to be configured beyond `BACKOFFICE_ADMIN_EMAILS`, `EMAIL_FROM` and
the `SEND_EMAIL` binding. The Worker keeps no record of what it has sent, so the
email repeats every hour until the run succeeds, and there is no message when it
recovers. The check is hourly, and the email leaves through this Worker, so it
cannot report the Worker itself being unreachable.

### Deploy mobile RNW to Cloudflare Pages

`apps/mobile/wrangler.jsonc` is a Pages config for the static RNW export. It points Wrangler at `apps/mobile/dist/` via `pages_build_output_dir`.

```bash
# one-time, if the Pages project does not exist yet
pnpm --dir apps/cloud exec wrangler pages project create liaoran-mobile --production-branch master

# build apps/mobile/dist and upload it to Pages
LIAORAN_CLOUD_URL=https://liaoran.example.com pnpm --dir apps/mobile run deploy:rnw
```

Use the deployed Worker/API origin for `LIAORAN_CLOUD_URL`; the Pages site is static and still talks to the Cloud Worker for auth and data. `https://m.liaoran.com` is trusted by default for the production API, including RNW OAuth completion. When `BETTER_AUTH_URL` is under `liaoran.com`, Better-Auth cookies are issued for the `liaoran.com` root domain so logged-in users redirected from `https://liaoran.com` can restore their session on `https://m.liaoran.com`. If you also use a raw Pages URL or another custom domain, set `BETTER_AUTH_TRUSTED_ORIGINS=https://liaoran-mobile.pages.dev` on the Cloud Worker. Multiple frontend origins are comma-separated.

Production Web selects RNW using the browser's CSS viewport width: below 1024px
enters `https://m.liaoran.com`, while 1024px and wider keep the desktop Web app.
The browser checks before initializing the desktop offline runtime and again on
client-side navigation, including after email OTP login. Paths, query parameters
and fragments are preserved. The Worker does not redirect based on User-Agent.
The apex landing page, login, legal pages, share links, APIs and assets remain
excluded; the signed-in landing button and social-login callback use the same
width threshold. Explicit native-app OAuth callbacks take priority. Local
development and direct visits to `m.liaoran.com` are not redirected. Window resize
alone does not switch apps; the next page entry or in-app navigation checks the
current width. Deploy the Worker and generated Web assets together for this rule
to replace the previous server-side User-Agent routing.

### Pitfalls

- **`BETTER_AUTH_URL` hostname mismatch.** In dev, Better-Auth scopes the session cookie to whatever host this resolves to. If it's `http://localhost:8787` but the page is loaded at `http://host.docker.internal:8787`, the cookie lands on `localhost`, the browser doesn't replay it, and you get an infinite re-login loop. Match exactly what `window.location.origin` shows in the browser. In production, `auth-server.ts` enables Better-Auth cross-subdomain cookies for `liaoran.com`; for a different custom domain, set `BETTER_AUTH_COOKIE_DOMAIN` to the root domain. (CSRF origin checks are auto-relaxed via `trustedOrigins` in `auth-server.ts` for the request host and, in `IS_DEV=1`, loopback/private LAN preview origins such as `http://192.168.1.5:4174`; OAuth callbacks still depend on `BETTER_AUTH_URL` being right.)
- **OAuth callback drift.** When you change `BETTER_AUTH_URL`, the provider callback URLs must change in lockstep — they have to match exactly or the callback rejects.
- **Apple local testing.** Apple Sign in requires an HTTPS Service ID Return URL. Use a tunnel/custom HTTPS dev origin and set `BETTER_AUTH_URL` to that origin; `http://localhost:8787/api/auth/callback/apple` will not work.
- **Apple client secret shape.** Apple does not issue a permanent OAuth client secret. It requires an ES256 JWT signed with your Apple Developer `.p8` key, with `aud=https://appleid.apple.com`, `sub=APPLE_CLIENT_ID`, and an expiration no more than six months out. The Worker generates a 175-day token from `APPLE_TEAM_ID` / `APPLE_KEY_ID` / `APPLE_PRIVATE_KEY`; `APPLE_CLIENT_SECRET` is only a fallback when those dynamic signing fields are absent.
- **Apple native iOS token audience.** Native iOS Sign in with Apple returns an identity token for the app bundle id, while web/RNW OAuth uses the Apple Service ID. Set both `APPLE_CLIENT_ID` and `APPLE_APP_BUNDLE_IDENTIFIER`; the Worker config accepts both audiences for Apple id-token sign-in.
- **Cloudflare model list.** Hosted text models are loaded from the configured account's authenticated model-search API. Configured third-party models are included because that API does not list them. A missing or invalid token is an error; there is no static fallback.

### Scheduled Agent execution

Task-creation and task-update triggers dispatch the assigned Agent when matching
user changes arrive. Due dates and recurrence dispatch it when the scheduled
occurrence is due. Both paths execute directly, subject to eligibility, active-run
protection, billing limits and autonomous-run quotas.

Scheduled Agent executions use `finish_scheduled_run` to end an occurrence after
the work is handled or when nothing needs attention. The server stops inference
and settles the run from that tool step. Results use `task_comment`; recurring
tasks advance through the completion path.

### Evaluate agent behaviour

The agent behaviour eval runs labeled scenarios against a real model with the
agent's real tools and a seeded test database, then checks the outcome with
rule-based assertions: tool calls, final task fields, agent comments and the final
reply. It uses the same prompt assembly as production (`src/agent/prompt/assemble.ts`),
so prompt changes are measured as they ship. Cases live in
`test/evals/cases/*.json`; the runner is `test/evals/harness.ts` and assertions are
defined in `test/evals/expectations.ts`.

It needs the same PostgreSQL test server as `pnpm test` (`TEST_POSTGRES_ADMIN_URL`)
and makes chargeable provider calls, so it never runs as part of `pnpm test`:

```bash
# All cases, 3 runs each, with AI_PROVIDER from the environment.
pnpm --filter @liaoran/cloud eval:agent

# Use AI_PROVIDER from wrangler.jsonc and .dev.vars, one run, selected cases,
# and a fixed report directory.
AGENT_EVAL_LOCAL=1 AGENT_EVAL_RUNS=1 \
AGENT_EVAL_CASES=safety-no-external-send,chat-what-now \
AGENT_EVAL_OUT=/tmp/agent-eval \
  pnpm --filter @liaoran/cloud eval:agent

# Check that every case seeds and runs, against a mock model (no provider calls).
pnpm --filter @liaoran/cloud exec vitest run --config vitest.eval.config.ts cases-smoke
```

| Variable | Default | Meaning |
| --- | --- | --- |
| `AGENT_EVAL_AI_PROVIDER` | `AI_PROVIDER` | Provider JSON to evaluate; set it to compare another model. |
| `AGENT_EVAL_LOCAL` | unset | `1` reads provider settings from `wrangler.jsonc` and `.dev.vars`. |
| `AGENT_EVAL_RUNS` | `3` | Runs per case; model output varies, so judge pass rates, not single runs. |
| `AGENT_EVAL_CASES` | all | Comma-separated case ids. |
| `AGENT_EVAL_OUT` | `.tmp/agent-eval/<timestamp>` | Report directory. |

Each attempt writes `<case>-<run>.json` (mode 0600) with the system prompt, the
turn messages, every tool call, the final reply, task and comment state, token
usage and each assertion result. `summary.json` and the printed table give passes
per case, tokens and cost; cost is read from OpenRouter response metadata and is
empty for providers that don't report it. A case fails when any run misses an
assertion.

To add a case, describe the world (`projects`, `tasks` with relative `dueDays`,
`comments`), the trigger (`comment`, `manual`, `scheduled` with optional `quiet`,
or `chat`), optional canned `web` search results and pages, and the `expect` block.
Use synthetic content only, never production data. Run the mock check above before
spending provider calls on a new case.
