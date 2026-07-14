import type {
  LocalSqlParam,
  LocalSqlStatement,
  LocalSqliteAdapter,
} from "@liaoran/shared";
import * as SQLite from "expo-sqlite";
import { Platform } from "react-native";

type DatabaseName = string | (() => string);

export type ExpoSqliteAdapter = LocalSqliteAdapter & {
  exportDatabase(): Promise<Uint8Array>;
};

function resolveName(name: DatabaseName): string {
  return typeof name === "function" ? name() : name;
}

// expo-sqlite's web backend stores every SQLite file in a fixed six-slot
// OPFS pool per origin (wa-sqlite AccessHandlePoolVFS) and never grows it.
// Rollback journals and temporary trees must therefore live in memory, or
// write transactions start failing with SQLITE_CANTOPEN ("cannot create
// file") as soon as a few database files occupy the pool. The replica is
// rebuildable from bootstrap, so the weaker crash durability of a memory
// journal is acceptable here.
const WEB_POOL_PRAGMAS =
  "PRAGMA journal_mode = MEMORY; PRAGMA temp_store = MEMORY;";

export function createExpoSqliteAdapter(params: {
  databaseName: DatabaseName;
}): ExpoSqliteAdapter {
  let db: SQLite.SQLiteDatabase | null = null;
  let currentName = "";

  async function openDb(): Promise<SQLite.SQLiteDatabase> {
    const nextName = resolveName(params.databaseName);
    if (db && currentName === nextName) return db;
    await db?.closeAsync?.();
    db = null;
    let next: SQLite.SQLiteDatabase;
    try {
      next = await SQLite.openDatabaseAsync(nextName);
    } catch (error) {
      // Web OPFS can be unavailable outright (insecure origins have no
      // navigator.storage.getDirectory) or unusable (pool held by another
      // context / out of pool slots). The replica is rebuilt from bootstrap
      // anyway, so fall back to a session-scoped in-memory database instead
      // of leaving the app without any local data layer.
      if (Platform.OS !== "web") throw error;
      console.warn(
        "[liaoran-sync] persistent OPFS database unavailable; using a non-persistent in-memory replica for this session",
        error instanceof Error ? error.message : String(error),
      );
      next = await SQLite.openDatabaseAsync(":memory:");
    }
    if (Platform.OS === "web") {
      try {
        await next.execAsync(WEB_POOL_PRAGMAS);
      } catch (error) {
        await next.closeAsync?.().catch(() => undefined);
        throw error;
      }
    }
    db = next;
    currentName = nextName;
    return db;
  }

  async function execOne(statement: LocalSqlStatement): Promise<void> {
    const database = await openDb();
    if ((statement.params ?? []).length === 0) {
      await database.execAsync(statement.sql);
      return;
    }
    await database.runAsync(statement.sql, statement.params ?? []);
  }

  return {
    async open() {
      await openDb();
    },
    async exec(statements) {
      for (const statement of statements) await execOne(statement);
    },
    async execRaw(sql) {
      await (await openDb()).execAsync(sql);
    },
    async select<T extends Record<string, unknown>>(
      sql: string,
      params: LocalSqlParam[] = [],
    ) {
      return (await openDb()).getAllAsync<T>(sql, params);
    },
    async exportDatabase() {
      return (await openDb()).serializeAsync();
    },
    async transaction<T>(run: () => Promise<T>): Promise<T> {
      const database = await openDb();
      let result!: T;
      await database.withTransactionAsync(async () => {
        result = await run();
      });
      return result;
    },
    async close() {
      await db?.closeAsync?.();
      db = null;
      currentName = "";
    },
  };
}

const REPLICA_REGISTRY_KEY = "liaoran-replica-db-registry";

function replicaRegistryStorage(): Storage | null {
  return (globalThis as { localStorage?: Storage }).localStorage ?? null;
}

/**
 * Web only: deletes every replica database this origin ever created except
 * the current one. The six-slot OPFS pool never grows, so each stale
 * per-user or per-version file permanently consumes a slot until the pool
 * is full and every write transaction fails.
 */
export async function retainOnlyReplicaDatabase(
  currentName: string,
): Promise<void> {
  if (Platform.OS !== "web") return;
  const storage = replicaRegistryStorage();
  if (!storage) return;
  let names: unknown = [];
  try {
    names = JSON.parse(storage.getItem(REPLICA_REGISTRY_KEY) ?? "[]");
  } catch {
    names = [];
  }
  const known = Array.isArray(names)
    ? names.filter((name): name is string => typeof name === "string")
    : [];
  for (const name of known) {
    if (name === currentName) continue;
    await SQLite.deleteDatabaseAsync(name).catch(() => undefined);
  }
  try {
    storage.setItem(REPLICA_REGISTRY_KEY, JSON.stringify([currentName]));
  } catch {
    // Registry persistence is best-effort; worst case a stale name is
    // retried on the next bind.
  }
}
