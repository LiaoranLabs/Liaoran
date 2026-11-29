# Contributing

Contributions are governed by section 7 of the
[Liaoran Community License 1.0](LICENSE). Read the terms before submitting a
contribution and discuss substantial changes with the maintainers first.

You keep ownership of your contribution. By intentionally submitting it for
inclusion, you confirm that you have the necessary rights and grant the Licensor
the copyright and patent permissions described in the license. These include
commercial sublicensing and offering future releases under different terms.
Existing compliant grants under a released license version remain in effect.

Identify third-party material and its license. Contributions made on behalf of
an employer or another rights holder require that party's authorization.
These submission terms apply to new contributions; rights in earlier
contributions must be established separately. Maintainers must confirm these
rights before incorporating external contributions. This is not a copyright
assignment. See [LICENSING.md](LICENSING.md) for the licensing summary.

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

For a public source release, archive the reviewed revision without Git history.
Omit the official Android Firebase client configuration so builders supply
their own project settings.

```bash
git archive --format=tar.gz --prefix=liaoran/ --output=../liaoran-source.tar.gz HEAD -- . ':(exclude)apps/mobile/google-services.json'
```

Scan the exported files for credentials before publishing. If publishing Git
history separately, review the files and metadata across every published ref.

Report security vulnerabilities privately using [SECURITY.md](SECURITY.md).
