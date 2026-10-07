import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import ts from "typescript";

export async function loadAiEnvironment(local) {
  if (!local) return process.env;
  const configFile = new URL("../../wrangler.jsonc", import.meta.url);
  const config = ts.parseConfigFileTextToJson(
    fileURLToPath(configFile),
    await readFile(configFile, "utf8"),
  );
  if (config.error) throw new Error("Invalid wrangler.jsonc");
  const text = await readFile(new URL("../../.dev.vars", import.meta.url), "utf8");
  return { ...config.config.vars, ...parseEnv(text), ...process.env };
}
