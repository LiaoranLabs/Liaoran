# Liaoran

<img src="logo.svg" width="96" alt="Liaoran logo">

English · [简体中文](README.zh-CN.md)

**Yet another to-do app with AI agents. Human-first. Serverless on Cloudflare.**

[Open Liaoran on the web](https://liaoran.com/) · [Download on the App Store](https://apps.apple.com/app/liaoran-get-things-done/id6772566021)

Capture ideas and commitments in Inbox, then decide what to act on, add to a
project, leave waiting, or keep for reference. Plan from Today and find tasks
by project, label, or context. Delegate tasks with a clear outcome to AI agents
that use project context, memory, and the tools you enable.

![Liaoran's web command palette and mobile task capture](docs/screenshot/example.png)

## Build your own agent workflows

Assign a task to an AI agent and write its instructions in the task description.
Set a trigger to run it when tasks are created or edited, or schedule a run for
a specific time and repeat it when needed.

Have an agent organize new Inbox items as you capture them, or schedule it to
check Waiting every Monday and leave a note on tasks that need your follow-up.

## Project engineering

The main web app and API run together in a serverless deployment on Cloudflare
Workers. Cloudflare Pages hosts the React Native Web build. Durable Objects
coordinate real-time sync and scheduled work. R2 stores workspace files, and
Hyperdrive connects the Worker to PostgreSQL.

## Repository Layout

```text
apps/
  web/        React + Vite web app
  cloud/      Cloudflare Worker API, web asset host, Durable Objects, PostgreSQL, R2,
              billing, auth, and agent runtime
  mobile/     Expo + React Native app, including React Native Web export
packages/
  shared/     Cross-platform schemas, types, hooks, utilities, task parsing,
              billing helpers, locales, and theme registry
  agent-core/ Agent run kinds, prompt kind registration, and shared hooks
```

The geometric logo construction, browser demo, and SVG export are in
[docs/design/logo](docs/design/logo/README.md).

## Stack

- Workspace: pnpm 10 + Turborepo
- Web: React 19, Vite, React Router, TanStack Query, Tailwind CSS, shadcn-style
  primitives
- Cloud: Cloudflare Workers, Hono, Better Auth, Drizzle ORM, PostgreSQL via Hyperdrive,
  R2, Dynamic Workers, and the
  Cloudflare/AI SDK agent runtime
- Mobile: Expo, React Native, NativeWind, RevenueCat purchases, React Native Web
- Tests: Vitest, Node test runner, TypeScript `tsc --noEmit`

## Quick Start

```bash
pnpm install
cp apps/cloud/.dev.vars.example apps/cloud/.dev.vars
```

Fill `apps/cloud/.dev.vars` with at least:

```bash
BETTER_AUTH_SECRET="$(openssl rand -hex 32)"
BETTER_AUTH_URL=http://localhost:8787
IS_DEV=1
```

Then initialize a fresh local PostgreSQL database and start the workspace:

```bash
pnpm --dir apps/cloud db:init:local
pnpm dev
```

The initializer applies the PostgreSQL migration chain atomically to a fresh database.
Local PostgreSQL defaults to `host.docker.internal:5432/liaoran`; the database
must already exist. Override the local URL with
`CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` when needed.
No old SQLite data is imported and no request performs schema migrations.

`pnpm dev` runs every workspace with a `dev` script through Turbo. The default
local entry points are:

```text
Web:    http://localhost:5173
Worker: http://localhost:8787
```

In a container or dev-proxy environment, the browser may see the Worker as
`host.docker.internal` instead of `localhost`. `BETTER_AUTH_URL` must match the
origin in the browser address bar, or Better Auth cookies will be scoped to the
wrong host.

With `IS_DEV=1`, sign in with an email address and the development verification
code `000000`. No email is sent in this mode. Registration and sign-in require
accepting the displayed terms, privacy policy and AI processing disclosure.

## Deployment configuration

The app identifiers, EAS project ID, Cloudflare resource names and service URLs
in this repository describe the official Liaoran apps.
Use your own resources and credentials when deploying a separate instance.
Configure `apps/cloud/wrangler.jsonc`, OAuth callback origins and billing products
for your deployment. See the cloud and mobile READMEs for platform setup.

Set `LIAORAN_CLOUD_URL` to your API origin and `EAS_PROJECT_ID` to your Expo project
when building a separate mobile app. For Android notifications, set
`GOOGLE_SERVICES_JSON` to the path of your own Firebase client configuration.
Restrict the client key to the APIs your app uses. Keep service-account keys
and store signing credentials outside Git.

Google Analytics 4 is optional. To count page views, sessions and active users,
set the web stream's `G-…` measurement ID in `VITE_GA_MEASUREMENT_ID` for the web
build and `EXPO_PUBLIC_GA_MEASUREMENT_ID` for the mobile web export. Both can use
the same stream. Disable Enhanced Measurement for that stream so Google does
not capture raw routes or count browser history changes a second time. See
[mobile analytics setup](apps/mobile/README.md#google-analytics-4) for the
Firebase settings for iOS and Android and how to verify collection.

PostHog works independently when both `VITE_POSTHOG_KEY` and `VITE_POSTHOG_HOST`
are configured. Copy `apps/web/.env.example` to an ignored local environment
file. Vite exposes these values to the browser, so use only public client IDs
and project tokens.

## License

Liaoran uses the [Liaoran Community License 1.0](LICENSE), a source-available
license with commercial restrictions. Personal use, enterprise internal use and
non-commercial community forks are permitted. Competitive paid hosting and
commercial derivative distribution, including white-label web and mobile apps,
require a separate commercial license from Rillwell Technology Pte. Ltd.

See [LICENSING.md](LICENSING.md) for permitted-use examples,
[CONTRIBUTING.md](CONTRIBUTING.md) for contribution terms, and
[SECURITY.md](SECURITY.md) for private vulnerability reporting.

## Root Commands

```bash
pnpm dev       # Start local development through Turbo
pnpm build     # Build buildable workspaces through Turbo
pnpm lint      # Run each workspace's type/static checks
pnpm test      # Run each workspace's tests
```

Cloud database and deploy commands are package-scoped to avoid ambiguous root
aggregates:

```bash
pnpm --dir apps/cloud db:init:local
pnpm --dir apps/cloud db:init
```

Run `pnpm --dir apps/cloud run deploy` to publish the Worker and Web with the
active Sandbox image. Use `pnpm --dir apps/cloud run deploy:full` for a first
deployment or changes to the Sandbox image or Container configuration.

See `apps/cloud/README.md` for Cloudflare resources, secrets, OAuth, billing,
PostgreSQL, Durable Objects, and deployment details.

## Package Commands

```bash
pnpm --dir apps/web dev
pnpm --dir apps/web build
pnpm --dir apps/web lint
pnpm --dir apps/web test

pnpm --dir apps/cloud dev
pnpm --dir apps/cloud lint
pnpm --dir apps/cloud test

pnpm --dir apps/mobile start
pnpm --dir apps/mobile build:rnw
pnpm --dir apps/mobile deploy:rnw
pnpm --dir apps/mobile ios
pnpm --dir apps/mobile android
pnpm --dir apps/mobile lint
pnpm --dir apps/mobile test
```

`apps/mobile build:rnw` generates a static React Native Web export in
`apps/mobile/dist/`. It can be served by any static host or deployed to
Cloudflare Pages. `apps/mobile deploy:rnw` builds the export and publishes it to
the `liaoran-mobile` Pages project on branch `master`.

Set `LIAORAN_CLOUD_URL=...` before building RNW to point the static app at the
target Worker/API origin. The build embeds only that URL; API requests start
when the browser opens the exported app. Local LAN previews require the Cloud
Worker to run with `IS_DEV=1` so loopback/private origins such as
`http://192.168.1.5:4174` are trusted. Production trusts
`https://m.liaoran.com` calling `https://liaoran.com` by default. Add any other
Pages or custom domain origins to the Worker `BETTER_AUTH_TRUSTED_ORIGINS`.

## Data Model Notes

- PostgreSQL stores accounts, sessions, billing, entitlements, usage, tasks,
  projects, labels, comments, notifications, shares and synchronization state.
- User tables use `user.id` as `tenant_key`, tenant-scoped composite keys, and
  forced row-level security. Global/tenant access shares `apps/cloud/src/db/index.ts`.
  The tenant context is set only inside a transaction under a restricted role.
- `UserData` remains the WebSocket/alarm coordinator, with business SQL in PostgreSQL.
- Agent/UserWorkspace-managed DO storage, R2 workspace files, and client offline
  SQLite remain unchanged.
- Hyperdrive query caching must be disabled for this transactional database.

See `apps/cloud/README.md` for PostgreSQL initialization and runtime role grants.

## Development Conventions

- Keep root `package.json` limited to cross-workspace commands.
- Keep Cloud database and deployment commands package-scoped in `apps/cloud`.
- When changing user-visible copy or locale keys, update
  `packages/shared/src/locales/schema.ts`, `en.ts`, and `zh-CN.ts` together.
- Add focused regression tests for user-visible behavior changes. For
  docs-only work, run the lightest relevant checks.
- Do not put raw API keys, OAuth secrets, billing secrets, or credentials in
  README examples, logs, or agent transcripts.
