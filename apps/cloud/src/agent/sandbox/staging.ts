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
