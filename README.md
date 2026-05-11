# Liaoran

Liaoran is a calm personal workbench for getting work out of your head, clarifying the next action, and delegating the right tasks to AI agents.

The product wedge is GTD-inspired personal workflow rather than generic project management:

1. **Capture** loose thoughts and commitments in the Inbox.
2. **Clarify** each item into an outcome, next action, project, or waiting-for item.
3. **Focus** from Today, Filters, labels, and project views.
4. **Delegate** well-scoped tasks to configured agents with the surrounding project context.

Boards, projects, labels, memory, tools, and agent runs support that loop; they are infrastructure for clear execution, not the first thing a new user has to understand.

## Repository layout

```text
apps/
  web/       React + Vite frontend
  cloud/     Cloudflare Worker — Hono API, Better Auth, per-user D1, agent runtime on Durable Objects
  desktop/   Electron shell that points BrowserWindow at apps/cloud
packages/
  shared/    Shared schemas and types
```

## Tech stack

- **Workspace:** pnpm + Turborepo
- **Frontend:** React 19, Vite, React Router, TanStack Query, Tailwind CSS
- **Backend:** Hono on Cloudflare Workers, Better Auth, Drizzle ORM, per-user D1, R2 spillover
- **Agent system:** provider/model configuration, tool registry, per-task Durable Object runtime, transcripts, workspace files
- **Desktop:** Electron + electron-builder (thin shell — no embedded backend)

## Local development

Install dependencies:

```bash
pnpm install
```

Start the full dev environment:

```bash
pnpm dev
```

The web app is served by Vite, usually at:

```text
http://localhost:5173
```

In containerized/dev-proxy environments the same app may be reachable at:

```text
http://host.docker.internal:5173
```

The local login screen accepts a display name and maps it to a local Better Auth account. Existing seeded/dev data often uses `zweb`.

## Common commands

```bash
pnpm build       # Build all apps/packages through Turbo
pnpm lint        # Typecheck/lint all configured workspaces
pnpm test        # Run all workspace tests
pnpm db:generate # Generate Drizzle migrations where configured
pnpm db:migrate  # Apply migrations where configured
pnpm db:push     # Push schema changes where configured
```

Package-scoped commands are also available:

```bash
pnpm --dir apps/web test
pnpm --dir apps/web lint
pnpm --dir apps/cloud test
pnpm --dir apps/cloud lint
pnpm --dir apps/desktop start
```

## Product orientation

The first-run path should stay GTD-first:

- After login, send users to **Getting started** (`/onboarding`) with a clear path into Inbox, not Projects.
- Use copy that explains the work loop in plain language: capture, clarify, focus, delegate.
- Keep Projects and Boards available for multi-step work, but do not require users to design a project system before they can get value.
- Treat agents as a powerful delegation layer after task clarification, not as the initial setup hurdle.

## Development notes

- Keep translations in `apps/web/src/locales/schema.ts`, `en.ts`, and `zh-CN.ts` in sync.
- Run typechecking after UI copy or route changes; missing translation keys are compile-time errors.
- Prefer small, reversible changes and add focused regression tests for user-visible behavior.
- Do not store raw API keys or credentials in agent transcripts or logs.
