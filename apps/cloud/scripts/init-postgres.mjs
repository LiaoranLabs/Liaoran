import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";
import ts from "typescript";

async function localDatabaseUrl() {
  const filename = new URL("../wrangler.jsonc", import.meta.url);
  const parsed = ts.parseConfigFileTextToJson(
    fileURLToPath(filename),
    await readFile(filename, "utf8"),
  );
  if (parsed.error) throw new Error("Invalid wrangler.jsonc");
  const url =
    process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ??
    parsed.config.hyperdrive?.find(
      (binding) => binding.binding === "HYPERDRIVE",
    )?.localConnectionString;
  if (!url) throw new Error("Missing local PostgreSQL connection string");
  return url;
}

// Initializes a fresh database. There is deliberately no SQLite import or
// incremental upgrade path. Never invoked automatically by the Worker.
const connectionString = process.argv.includes("--local")
  ? await localDatabaseUrl()
  : process.env.DATABASE_URL;
if (!connectionString)
  throw new Error(
    "Set DATABASE_URL, or pass --local to initialize the configured development database",
  );
const client = new pg.Client({
  connectionString,
  connectionTimeoutMillis: 10_000,
});
try {
  const ddl = await readFile(
    new URL("../migrations/postgres/0000_init.sql", import.meta.url),
    "utf8",
  );
  await client.connect();
  await client.query("BEGIN");
  await client.query(ddl);
  await client.query("COMMIT");
  console.log("PostgreSQL schema initialized");
} catch (error) {
  await client.query("ROLLBACK").catch(() => undefined);
  throw error;
} finally {
  await client.end();
}
