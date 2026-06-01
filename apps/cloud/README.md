# @liaoran/cloud

Cloudflare Workers app — Hono routes + Better-Auth + Durable Objects. Hosts the API, serves the built `apps/web` bundle, and runs each `agent_task` inside a `LiaoranTaskAgent` Durable Object.

## Local development

```bash
cp apps/cloud/.dev.vars.example apps/cloud/.dev.vars
# fill in BETTER_AUTH_SECRET (openssl rand -hex 32) and any GitHub OAuth ids
pnpm --dir apps/cloud db:migrate:control:local   # creates the control D1
pnpm dev                                          # wrangler dev + vite
```

The wrangler dev listener defaults to `http://localhost:8787`. In containerized environments it's reached at `http://host.docker.internal:8787` instead — set `BETTER_AUTH_URL` to whichever host the **browser** sees, not what the worker binds to (see "Pitfalls" below).

Log in by typing a display name on the local sign-in screen. The page slugs the name (e.g. `zweb` → `zweb@local.liaoran.com`) and uses `liaoran-local-auth` as the password — first submit auto-creates the Better-Auth user, subsequent ones sign in.

### Resetting local state

```bash
# stop wrangler dev first
rm -rf apps/cloud/.wrangler/state
pnpm --dir apps/cloud db:migrate:control:local
pnpm dev
```

Per-user data D1s live inside `LocalD1Vault` Durable Objects (`apps/cloud/src/local-d1.ts`) — they're auto-provisioned on first request and migrated by `apps/cloud/src/lib/user-migrations.ts`. Live data sits in the DO sqlite under `.wrangler/state/v3/do/liaoran-cloud-LocalD1Vault/`. There is no shared user-schema D1 binding; per-user databases are minted on demand (dev: a `LocalD1Vault` DO per user; prod: a real Cloudflare D1 per user via `D1Manager.create`).

## Environment variables

| Var                    | Required          | Where it's set              | Notes                                                                                            |
| ---------------------- | ----------------- | --------------------------- | ------------------------------------------------------------------------------------------------ |
| `BETTER_AUTH_SECRET`   | yes               | secret                      | Random 32+ byte hex (`openssl rand -hex 32`). Signs session cookies.                             |
| `BETTER_AUTH_URL`      | recommended       | secret                      | Origin used to mint cookies and OAuth callback URLs. Must match the host the browser sees.       |
| `BETTER_AUTH_COOKIE_DOMAIN` | optional     | secret / dashboard var      | Root cookie domain override for cross-subdomain sessions. `liaoran.com` is inferred in production. |
| `BETTER_AUTH_TRUSTED_ORIGINS` | when extra static frontends use a different origin | secret / dashboard var | Comma-separated frontend origins trusted by Better-Auth and CORS. `https://m.liaoran.com` is built in. |
| `GITHUB_CLIENT_ID`     | for GitHub signin | secret                      | OAuth app client id.                                                                             |
| `GITHUB_CLIENT_SECRET` | for GitHub signin | secret                      | OAuth app client secret.                                                                         |
| `GOOGLE_CLIENT_ID`     | for Google signin | secret                      | OAuth 2.0 client id from Google Cloud Console.                                                   |
| `GOOGLE_CLIENT_SECRET` | for Google signin | secret                      | OAuth 2.0 client secret. Pair with `GOOGLE_CLIENT_ID`; either both or neither.                   |
| `APPLE_CLIENT_ID`      | for Apple signin  | secret                      | Apple Service ID (not Team ID).                                                                  |
| `APPLE_TEAM_ID`        | for Apple signin  | secret                      | Apple Developer Team ID used as the JWT issuer when dynamically signing Apple client secrets.      |
| `APPLE_KEY_ID`         | for Apple signin  | secret                      | Key ID for the Sign in with Apple `.p8` private key.                                              |
| `APPLE_PRIVATE_KEY`    | for Apple signin  | secret                      | Sign in with Apple `.p8` private key PEM. The Worker signs the short-lived client secret JWT.      |
| `APPLE_CLIENT_SECRET`  | optional Apple fallback | secret                 | Pre-generated signed JWT client secret. Used only when dynamic `.p8` signing fields are not configured. |
| `APPLE_APP_BUNDLE_IDENTIFIER` | optional for Apple native token checks | secret / dashboard var | iOS bundle id, only needed if accepting native Apple ID tokens directly.                         |
| `CF_ACCOUNT_ID`        | for prod D1       | `wrangler.jsonc` `vars`     | Used by the `D1Manager` to provision per-user D1s and by the live Workers AI model listing.      |
| `CF_API_TOKEN`         | for prod D1       | secret                      | Token with D1 + Workers AI read scopes. Unset in dev (`IS_DEV=1` routes through `LocalD1Vault`). |
| `IS_DEV`               | dev only          | `.dev.vars`                 | When `1`, every D1 hop uses `LocalD1Vault` Durable Objects instead of Cloudflare D1.             |
| `AI_PROVIDER`          | optional          | secret (prod) / `.dev.vars` | Deploy-time fallback for agents that haven't bound a provider/model. See below.                  |
| `BRAVE_SEARCH_API_KEY` | optional          | secret (prod) / `.dev.vars` | Brave Search subscription token. Unlocks the agent's `web_search` tool. See below.               |

In dev these come from `apps/cloud/.dev.vars` (gitignored, copied from `.dev.vars.example`). In prod, set each via `wrangler secret put`.

### `AI_PROVIDER` — deploy-time fallback

A JSON string the worker reads to fill in `provider` + `model` for any agent whose `botConfig` doesn't bind them. When set, freshly-created agents look "bound" in the UI immediately — no per-user trip through Settings → Providers. Shape:

```json
{ "provider": "claude", "model": "claude-3-5-sonnet-latest", "apiKey": "sk-ant-...", "baseUrl": "" }
```

- `provider` + `model` are required. They're the only fields the worker ever surfaces — they ride along on the agent payloads the frontend already renders.
- `apiKey` / `baseUrl` are optional and stay server-side. They're injected only into `resolveModel` when the user's `provider_settings` row for this provider lacks them, so a deploy admin can ship one API key for everyone without each user pasting it in Settings. They never appear in API responses, WS broadcasts, or DO storage.
- Fallback semantics: an agent that has bound its own `provider` + `model` always wins. The env value kicks in only when both are missing — same tuple, never mixing the agent's `provider` with the env's `model`.
- Unset → agents must bind their own provider in Settings, same as before.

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

## Deploying to Cloudflare

### One-time setup per Cloudflare account

The `database_id` and `bucket_name` values in `wrangler.jsonc` belong to whoever created the project — first deploys from a fresh account need their own resources.

```bash
# create the control-plane D1
pnpm --dir apps/cloud exec wrangler d1 create liaoran-control

# create the R2 bucket
pnpm --dir apps/cloud exec wrangler r2 bucket create liaoran-artifacts
```

`wrangler d1 create` prints a UUID — paste it into `wrangler.jsonc` under `d1_databases[].database_id` for the `liaoran_control` binding. Replace the `vars.CF_ACCOUNT_ID` value with your own account id (find it under any zone in the dashboard, or `wrangler whoami`). Per-user D1s aren't created here — `D1Manager.create` mints one per user on first login via the Cloudflare REST API.

### Deploy

```bash
# push every secret (one-time, then again whenever a value changes)
pnpm --dir apps/cloud exec wrangler secret put BETTER_AUTH_SECRET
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
pnpm --dir apps/cloud exec wrangler secret put CF_ACCOUNT_ID
# Optional — only needed for the agent's web_search tool.
pnpm --dir apps/cloud exec wrangler secret put BRAVE_SEARCH_API_KEY

# apply remote control-plane migrations (user/session/account tables for Better-Auth)
pnpm --dir apps/cloud db:migrate:control

# build apps/web and deploy the worker
# (`run` is required — `pnpm deploy` is a pnpm built-in that shadows the script)
pnpm --dir apps/cloud run deploy
```

After the first deploy:

1. Set `BETTER_AUTH_URL` to your deployed origin, e.g. `https://liaoran.example.com`. No trailing slash.
2. In the GitHub OAuth app settings, register the production callback: `${BETTER_AUTH_URL}/api/auth/callback/github`.
3. If Google signin is on, add `${BETTER_AUTH_URL}/api/auth/callback/google` as an authorized redirect URI on the Google OAuth client and publish the consent screen (or keep yourself on the test-user list while unverified).
4. If Apple signin is on, create a Sign in with Apple Service ID, set its Return URL to `${BETTER_AUTH_URL}/api/auth/callback/apple`, and set `APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, and `APPLE_PRIVATE_KEY` Worker secrets. The Worker signs Apple's short-lived `client_secret` JWT at runtime and caches it in-memory. Apple requires an HTTPS return URL and does not accept localhost/plain-HTTP callbacks.
5. Hit `/api/auth/sign-up/email` (or your sign-in surface) to verify auth round-trips.

Provider callbacks stay on the Cloud Worker. For RNW, `https://m.liaoran.com/auth/callback` is only the app callback passed through Better-Auth after the provider flow completes; do not add it to Google, GitHub, or Apple provider callback settings.

### Deploy mobile RNW to Cloudflare Pages

`apps/mobile/wrangler.jsonc` is a Pages config for the static RNW export. It points Wrangler at `apps/mobile/dist/` via `pages_build_output_dir`.

```bash
# one-time, if the Pages project does not exist yet
pnpm --dir apps/cloud exec wrangler pages project create liaoran-mobile --production-branch main

# build apps/mobile/dist and upload it to Pages
LIAORAN_CLOUD_URL=https://liaoran.example.com pnpm --dir apps/mobile run deploy:rnw
```

Use the deployed Worker/API origin for `LIAORAN_CLOUD_URL`; the Pages site is static and still talks to the Cloud Worker for auth and data. `https://m.liaoran.com` is trusted by default for the production API, including RNW OAuth completion. When `BETTER_AUTH_URL` is under `liaoran.com`, Better-Auth cookies are issued for the `liaoran.com` root domain so logged-in users redirected from `https://liaoran.com` can restore their session on `https://m.liaoran.com`. If you also use a raw Pages URL or another custom domain, set `BETTER_AUTH_TRUSTED_ORIGINS=https://liaoran-mobile.pages.dev` on the Cloud Worker. Multiple frontend origins are comma-separated.

### Pitfalls

- **`BETTER_AUTH_URL` hostname mismatch.** In dev, Better-Auth scopes the session cookie to whatever host this resolves to. If it's `http://localhost:8787` but the page is loaded at `http://host.docker.internal:8787`, the cookie lands on `localhost`, the browser doesn't replay it, and you get an infinite re-login loop. Match exactly what `window.location.origin` shows in the browser. In production, `auth-server.ts` enables Better-Auth cross-subdomain cookies for `liaoran.com`; for a different custom domain, set `BETTER_AUTH_COOKIE_DOMAIN` to the root domain. (CSRF origin checks are auto-relaxed via `trustedOrigins` in `auth-server.ts` for the request host and, in `IS_DEV=1`, loopback/private LAN preview origins such as `http://192.168.1.5:4174`; OAuth callbacks still depend on `BETTER_AUTH_URL` being right.)
- **OAuth callback drift.** When you change `BETTER_AUTH_URL`, the provider callback URLs must change in lockstep — they have to match exactly or the callback rejects.
- **Apple local testing.** Apple Sign in requires an HTTPS Service ID Return URL. Use a tunnel/custom HTTPS dev origin and set `BETTER_AUTH_URL` to that origin; `http://localhost:8787/api/auth/callback/apple` will not work.
- **Apple client secret shape.** Apple does not issue a permanent OAuth client secret. It requires an ES256 JWT signed with your Apple Developer `.p8` key, with `aud=https://appleid.apple.com`, `sub=APPLE_CLIENT_ID`, and an expiration no more than six months out. The Worker generates a 175-day token from `APPLE_TEAM_ID` / `APPLE_KEY_ID` / `APPLE_PRIVATE_KEY`; `APPLE_CLIENT_SECRET` is only a fallback when those dynamic signing fields are absent.
- **Stale per-user data after a schema change.** `apps/cloud/src/lib/user-migrations.ts` is hand-maintained: every drizzle-kit generate output needs an entry there _and_ an import. CI doesn't catch a missing entry; the DO will silently use the old schema until the next manual sync.
- **Workers AI model list in dev.** Without `CF_API_TOKEN` the Workers AI model picker falls back to a curated static list (`WORKERS_AI_FALLBACK` in `ai-providers.ts`). That's intentional — set the token only if you want the live catalog.
