# Liaoran

Liaoran is a personal execution workspace for turning loose commitments into
clear next actions, then delegating well-scoped work to AI agents when that is
useful.

The product loop is GTD-inspired, but the app is not a generic project
management tool:

1. Capture ideas, commitments, and tasks into Inbox.
2. Clarify inbox items into outcomes, next actions, projects, waiting items, or
   reference material.
3. Focus from Today, filters, labels, contexts, and project views.
4. Delegate bounded tasks to configured agents with project context, memory, and
   enabled tools.

Projects, labels, memory, workspaces, tool configuration, billing, and agent
runs all support that loop.

## Repository Layout

```text
apps/
  web/        React + Vite web app
  cloud/      Cloudflare Worker API, web asset host, Durable Objects, D1, R2,
              billing, auth, and agent runtime
  desktop/    Electron shell for the Cloud/Web app
  mobile/     Expo + React Native app, including React Native Web export
packages/
  shared/     Cross-platform schemas, types, hooks, utilities, task parsing,
              billing helpers, locales, and theme registry
  agent-core/ Agent run kinds, prompt kind registration, and shared hooks
```

## Stack

- Workspace: pnpm 10 + Turborepo
- Web: React 19, Vite, React Router, TanStack Query, Tailwind CSS, shadcn-style
  primitives
- Cloud: Cloudflare Workers, Hono, Better Auth, Drizzle ORM, D1 control DB,
  Durable Object SQLite for user data, R2, Dynamic Workers, and the
  Cloudflare/AI SDK agent runtime
- Mobile: Expo, React Native, NativeWind, RevenueCat purchases, React Native Web
- Desktop: Electron + electron-builder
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

Then create the local control database and start the workspace:

```bash
pnpm --dir apps/cloud db:migrate:control:local
pnpm dev
```

The control command applies the single
`apps/cloud/migrations/control/init.sql` schema to an empty local D1. It is an
initializer, not an in-place upgrade path. If the control schema changes, stop
the Worker and remove `apps/cloud/.wrangler/state` before applying it again.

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

The local sign-in page accepts a display name. The page slugs it into a local
email such as `zweb@local.liaoran.com` and uses the development password
`liaoran-local-auth`.

## Root Commands

```bash
pnpm dev       # Start local development through Turbo
pnpm build     # Build buildable workspaces through Turbo
pnpm lint      # Run each workspace's type/static checks
pnpm test      # Run each workspace's tests
```

Desktop packaging commands stay at the root so release entry points are
consistent:

```bash
pnpm dist
pnpm dist:mac
pnpm dist:mac:x64
pnpm dist:mac:arm64
pnpm dist:mac:universal
pnpm dist:linux
pnpm dist:win
```

Cloud database and deploy commands are package-scoped to avoid ambiguous root
aggregates:

```bash
pnpm --dir apps/cloud db:migrate:control:local
pnpm --dir apps/cloud db:migrate:control
pnpm --dir apps/cloud run deploy
```

See `apps/cloud/README.md` for Cloudflare resources, secrets, OAuth, billing,
D1, Durable Objects, and deployment details.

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

pnpm --dir apps/desktop start
pnpm --dir apps/desktop build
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

- `liaoran-control` D1 stores auth, sessions, billing subscriptions,
  entitlements, usage snapshots, and provisioning metadata. A fresh database
  is initialized from `apps/cloud/migrations/control/init.sql`; an existing
  control database is never upgraded in place.
- User-owned product data lives in each user's `UserData` Durable Object SQLite
  store. Fresh stores are initialized once from
  `apps/cloud/migrations/user/init.sql`; existing stores are never upgraded in
  place.
- Project workspace files live in R2-backed user workspaces and are exposed to
  agents through the Cloud runtime.

Control-schema changes require a maintenance cutover: block traffic, wipe or
recreate the control D1, apply `init.sql`, deploy the matching Worker, and then
restore traffic. This deliberately deletes users, accounts, sessions,
entitlements, billing state and webhook history, usage snapshots, push-device
ownership, and provisioning metadata. Recreating the D1 also requires updating
its `database_id` in `apps/cloud/wrangler.jsonc`.

## Development Conventions

- Keep root `package.json` limited to cross-workspace commands and desktop
  release commands.
- Keep Cloud database and deployment commands package-scoped in `apps/cloud`.
- When changing user-visible copy or locale keys, update
  `packages/shared/src/locales/schema.ts`, `en.ts`, and `zh-CN.ts` together.
- Add focused regression tests for user-visible behavior changes. For
  docs-only work, run the lightest relevant checks.
- Do not put raw API keys, OAuth secrets, billing secrets, or credentials in
  README examples, logs, or agent transcripts.
