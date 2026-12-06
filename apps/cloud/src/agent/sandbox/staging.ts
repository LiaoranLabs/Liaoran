export const SANDBOX_STATE_DIR = "/var/lib/liaoran";
export const SANDBOX_LOCAL_DIR = `${SANDBOX_STATE_DIR}/local`;
export const SANDBOX_STORE_PATH = "/var/lib/computerd.db";
export const SANDBOX_LOCAL_PATHS = [
  "**/node_modules",
  "**/.venv",
  "**/venv",
  "**/__pycache__",
  "**/.cache",
  "**/.git",
  "**/.pnpm-store",
  "**/.yarn/cache",
  "**/.pytest_cache",
  "**/.mypy_cache",
  "**/.ruff_cache",
  "**/.tox",
  "**/.gradle",
  "**/.next",
  "**/.nuxt",
  "**/.svelte-kit",
  "**/.turbo",
  "**/.parcel-cache",
];

const LOCAL_NAMES = SANDBOX_LOCAL_PATHS.map((pattern) =>
  pattern.slice("**/".length).split("/"),
);

export function isSandboxLocalPath(path: string) {
  const parts = path.split("/");
  return LOCAL_NAMES.some((names) =>
    parts.some((_, start) =>
      names.every((name, offset) => parts[start + offset] === name),
    ),
  );
}
