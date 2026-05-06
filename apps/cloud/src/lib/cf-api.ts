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

export async function executeOnD1(
  env: CfApiEnv,
  databaseId: string,
  sql: string,
  params: string[] = [],
): Promise<void> {
  // query() returns an async-paginated iterable; consuming it surfaces
  // any per-result error. We don't need the rows for schema migrations.
  const results = client(env).d1.database.query(databaseId, {
    account_id: env.CF_ACCOUNT_ID,
    sql,
    params,
  });
  for await (const _ of results) {
    // drain
  }
}
