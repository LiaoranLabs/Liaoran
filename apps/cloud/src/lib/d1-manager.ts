import Cloudflare from "cloudflare";
import { eq } from "drizzle-orm";
import { drizzle as d1Drizzle } from "drizzle-orm/d1";
import { buildClientSyncOp, type SqlParam } from "@liaoran/shared";
import * as control from "../db/control/schema";
import type { LocalD1Vault } from "../local-d1";
import { instrumentD1Manager } from "./sql-log";
import { isUserSyncMutationSql } from "./sync-sql";
import { submitUserOp } from "./user-oplog";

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

  exportSqlDump(input: D1SqlDumpExportInput): Promise<D1SqlDumpExportResult>;
}

export interface D1SqlDumpExportInput {
  databaseId: string;
  tables: readonly string[];
  currentBookmark?: string;
}

export type D1SqlDumpExportResult =
  | {
      status: "pending";
      atBookmark?: string;
      messages?: string[];
    }
  | {
      status: "complete";
      atBookmark?: string;
      downloadUrl?: string;
      expiresAt?: string;
      filename?: string;
      messages?: string[];
      sql?: string;
    };

const D1_EXPORT_SIGNED_URL_TTL_MS = 55 * 60 * 1000;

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

  async exportSqlDump(
    input: D1SqlDumpExportInput,
  ): Promise<D1SqlDumpExportResult> {
    const response = await this.cf.d1.database.export(input.databaseId, {
      account_id: this.accountId,
      output_format: "polling",
      ...(input.currentBookmark
        ? { current_bookmark: input.currentBookmark }
        : {}),
      dump_options: { tables: [...input.tables] },
    });

    if (response.status === "error") {
      throw new Error(response.error ?? "Cloudflare D1 export failed");
    }

    const signedUrl = response.result?.signed_url;
    if (response.status === "complete" && signedUrl) {
      return {
        status: "complete",
        atBookmark: response.at_bookmark ?? input.currentBookmark,
        downloadUrl: signedUrl,
        expiresAt: new Date(
          Date.now() + D1_EXPORT_SIGNED_URL_TTL_MS,
        ).toISOString(),
        filename: response.result?.filename,
        messages: response.messages,
      };
    }
    if (response.status === "complete") {
      throw new Error("Cloudflare D1 export completed without a signed URL");
    }

    return {
      status: "pending",
      atBookmark: response.at_bookmark ?? input.currentBookmark,
      messages: response.messages,
    };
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

  async exportSqlDump(input: D1SqlDumpExportInput) {
    const stub = this.ns.get(this.ns.idFromName(input.databaseId));
    const dump = await stub.dump([...input.tables]);
    return {
      status: "complete" as const,
      filename: `${input.databaseId}.sql`,
      sql: dump.sql,
    };
  }
}

export type D1ManagerEnv = Pick<
  Env,
  | "CF_ACCOUNT_ID"
  | "CF_API_TOKEN"
  | "IS_DEV"
  | "LOCAL_D1"
  | "UserOpLog"
  | "liaoran_control"
>;

export interface D1ManagerOptions {
  // Skip the UserOpLog interceptor and write straight to D1. Exists only
  // to break oplog self-recursion: the oplog applies its own ops via D1
  // (see sync/user-oplog.ts), and without this the interceptor would
  // re-capture those writes as new ops. Not a general "skip sync" escape
  // hatch — every normal write should flow through the oplog.
  bypassUserOpLog?: boolean;
}

function syncParam(value: unknown): SqlParam {
  if (value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    value === null
  ) {
    return value;
  }
  return JSON.stringify(value);
}

function createUserOpLogD1Manager(
  env: D1ManagerEnv,
  inner: D1Manager,
): D1Manager {
  const databaseUserIds = new Map<string, Promise<string | null>>();

  const resolveUserId = (databaseId: string) => {
    let promise = databaseUserIds.get(databaseId);
    if (!promise) {
      promise = (async () => {
        const db = d1Drizzle(env.liaoran_control, { schema: control });
        const [row] = await db
          .select({ userId: control.userDatabases.userId })
          .from(control.userDatabases)
          .where(eq(control.userDatabases.databaseId, databaseId))
          .limit(1);
        return row?.userId ?? null;
      })();
      databaseUserIds.set(databaseId, promise);
    }
    return promise;
  };

  return {
    create: (...args) => inner.create(...args),
    exportSqlDump: (input) => inner.exportSqlDump(input),
    async query(databaseId, sql, params = []) {
      if (!isUserSyncMutationSql(sql)) {
        return inner.query(databaseId, sql, params);
      }
      const userId = await resolveUserId(databaseId);
      if (!userId) {
        return inner.query(databaseId, sql, params);
      }

      const op = await buildClientSyncOp({
        opId: crypto.randomUUID(),
        clientId: "cloud",
        entity: "sql",
        entityId: "user-db",
        kind: "exec",
        payload: {
          statements: [
            {
              sql,
              params: params.map(syncParam),
            },
          ],
        },
        createdAt: new Date().toISOString(),
      });
      const result = await submitUserOp<{ rows?: unknown[][] }>(
        env.UserOpLog,
        userId,
        op,
      );
      const rows = result.result?.rows;
      return { rows: Array.isArray(rows) ? rows : [] };
    },
  };
}

export function getD1Manager(
  env: D1ManagerEnv,
  options: D1ManagerOptions = {},
): D1Manager {
  let manager: D1Manager;
  if (env.IS_DEV === "1") {
    if (!env.LOCAL_D1) {
      throw new Error("LOCAL_D1 binding required when IS_DEV=1");
    }
    manager = new LocalD1Manager(env.LOCAL_D1);
  } else {
    if (!env.CF_API_TOKEN) {
      throw new Error("CF_API_TOKEN required in production mode");
    }
    manager = new CloudflareD1Manager(env.CF_ACCOUNT_ID, env.CF_API_TOKEN);
  }
  if (!options.bypassUserOpLog) {
    manager = createUserOpLogD1Manager(env, manager);
  }
  return instrumentD1Manager(manager, env);
}
