import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import ts from "typescript";

export async function connectionStringFor(local) {
  if (!local) {
    if (!process.env.DATABASE_URL?.trim())
      throw new Error(
        "Set DATABASE_URL or use --local for the development database",
      );
    return process.env.DATABASE_URL;
  }
  const override =
    process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE;
  if (override?.trim()) return override;
  const filename = new URL("../../wrangler.jsonc", import.meta.url);
  const parsed = ts.parseConfigFileTextToJson(
    fileURLToPath(filename),
    await readFile(filename, "utf8"),
  );
  if (parsed.error) throw new Error("Invalid wrangler.jsonc");
  const url = parsed.config.hyperdrive?.find(
    (binding) => binding.binding === "HYPERDRIVE",
  )?.localConnectionString;
  if (!url) throw new Error("Missing local PostgreSQL connection string");
  return url;
}
