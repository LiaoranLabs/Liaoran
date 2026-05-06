import Cloudflare from "cloudflare";

// Thin wrapper around Cloudflare's official TypeScript SDK for the
// API calls our worker makes at runtime: programmatic D1 creation
// and arbitrary SQL execution against any D1 the account owns.

export type CfApiEnv = {
  CF_ACCOUNT_ID: string;
  CF_API_TOKEN: string;
};

function client(env: CfApiEnv): Cloudflare {
  return new Cloudflare({ apiToken: env.CF_API_TOKEN });
}

type LocationHint = "apac" | "wnam" | "enam" | "weur" | "eeur" | "oc";

// No default — let Cloudflare pick the primary region based on the
// edge where the API call originates. Override per-call when a better
// hint is available (e.g. from the user's cf-ipcountry at signup).
export async function createD1(
  env: CfApiEnv,
  name: string,
  locationHint?: LocationHint,
): Promise<{ databaseId: string; databaseName: string }> {
  const result = await client(env).d1.database.create({
    account_id: env.CF_ACCOUNT_ID,
    name,
    primary_location_hint: locationHint,
  });
  if (!result.uuid || !result.name) {
    throw new Error("createD1: SDK returned no uuid/name");
  }
  return { databaseId: result.uuid, databaseName: result.name };
}

// Executes SQL against any D1 in the account, returning row arrays
// (Object.values per row) suitable for Drizzle's sqlite-proxy driver.
// Schema-apply callers ignore the return; query callers consume it.
export async function queryD1(
  env: CfApiEnv,
  databaseId: string,
  sql: string,
  params: unknown[] = [],
): Promise<{ rows: unknown[][] }> {
  const stream = client(env).d1.database.query(databaseId, {
    account_id: env.CF_ACCOUNT_ID,
    sql,
    params: params as string[],
  });
  const rows: unknown[][] = [];
  for await (const result of stream) {
    const block = result.results as Record<string, unknown>[] | undefined;
    if (!block) continue;
    for (const r of block) rows.push(Object.values(r));
  }
  return { rows };
}
