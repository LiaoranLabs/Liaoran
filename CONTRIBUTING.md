# Contributing

License selection is pending. Discuss substantial contributions with the
maintainers before starting work.

Follow [README.md](README.md) for setup and package commands. The supported apps
are `apps/cloud`, `apps/web` and `apps/mobile`. The former server and desktop apps
have been retired.

Use the Node.js and pnpm versions specified by the project. Follow `AGENTS.md`
when using coding agents in the shared workspace, including the restriction on
running `pnpm install` there.

Keep changes focused and explain the resulting behavior and validation in the
pull request. Add translations to both shared locales when changing visible copy.
Do not add UI tests. Use focused tests for domain logic and manually verify UI
changes on the affected platforms. Run the relevant package type checks before
submitting changes.

Keep generated builds, runtime workspaces, database dumps, signing material and
credentials outside Git. Use placeholder values in configuration examples and
your own cloud, authentication, analytics and billing resources for deployments.
Preserve third-party copyright and license notices.

Before publishing, scan the available Git history for credentials.

Report security vulnerabilities privately using [SECURITY.md](SECURITY.md).
