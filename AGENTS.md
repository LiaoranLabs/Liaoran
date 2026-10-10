## Project Working Rules

1. Do not write UI test cases.
2. Delete existing UI test cases when you encounter them.
3. Do not run `pnpm install` (including `corepack pnpm install`); it can overwrite the host machine's `node_modules`.
4. Do not commit automatically. Commit only when the user explicitly requests it.
5. Do not start `workerd` on your own.
6. Keep code logic clear and concise. Do not add code comments.
