import Cloudflare from "cloudflare";
import type { LocalD1Vault } from "../local-d1";
import { instrumentD1Manager } from "./sql-log";

export type LocationHint = "apac" | "wnam" | "enam" | "weur" | "eeur" | "oc";

// Programmatic D1 management: creating new databases and executing
// SQL against any database in the fleet. Two implementations:
//   - CloudflareD1Manager: real CF REST API for production.
//   - LocalD1Manager:      LocalD1Vault Durable Object for dev — fully
//                          offline, SQLite-backed, no account spend.
// Same surface either way; getD1Manager(env) picks based on IS_DEV.
export interface D1Manager {
  create(
    name: string,
    locationHint?: LocationHint,
  ): Promise<{ databaseId: string; databaseName: string }>;

  // Executes SQL against any database in the fleet, returning row
  // arrays (Object.values per row) suitable for Drizzle's sqlite-proxy
  // driver. Schema-apply callers ignore the return; query callers
  // consume it.
  query(
    databaseId: string,
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: unknown[][] }>;
}

class CloudflareD1Manager implements D1Manager {
  private cf: Cloudflare;

  constructor(
    private accountId: string,
    apiToken: string,
  ) {
    this.cf = new Cloudflare({ apiToken });
  }

  async create(name: string, locationHint?: LocationHint) {
    const result = await this.cf.d1.database.create({
      account_id: this.accountId,
      name,
      primary_location_hint: locationHint,
    });
    if (!result.uuid || !result.name) {
      throw new Error("CloudflareD1Manager.create: SDK returned no uuid/name");
    }
    return { databaseId: result.uuid, databaseName: result.name };
  }

  async query(databaseId: string, sql: string, params: unknown[] = []) {
    const stream = this.cf.d1.database.query(databaseId, {
      account_id: this.accountId,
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
}

class LocalD1Manager implements D1Manager {
  constructor(private ns: DurableObjectNamespace<LocalD1Vault>) {}

  async create(name: string, _locationHint?: LocationHint) {
    // DOs are auto-created on first access; "create" just mints a
    // uuid the caller can hand to query() later.
    return { databaseId: crypto.randomUUID(), databaseName: name };
  }

  async query(databaseId: string, sql: string, params: unknown[] = []) {
    const stub = this.ns.get(this.ns.idFromName(databaseId));
    return stub.exec(sql, params);
  }
}

export type D1ManagerEnv = Pick<
  Env,
  "CF_ACCOUNT_ID" | "CF_API_TOKEN" | "IS_DEV" | "LOCAL_D1"
>;

export function getD1Manager(env: D1ManagerEnv): D1Manager {
  let manager: D1Manager;
  if (env.IS_DEV === "1") {
    if (!env.LOCAL_D1) {
      throw new Error("LOCAL_D1 binding required when IS_DEV=1");
    }
    manager = new LocalD1Manager(env.LOCAL_D1);
    return instrumentD1Manager(manager, env);
  }
  if (!env.CF_API_TOKEN) {
    throw new Error("CF_API_TOKEN required in production mode");
  }
  manager = new CloudflareD1Manager(env.CF_ACCOUNT_ID, env.CF_API_TOKEN);
  return instrumentD1Manager(manager, env);
}
