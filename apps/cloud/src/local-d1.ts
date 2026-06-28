import { DurableObject } from "cloudflare:workers";

// Dev-only: each instance is a SQLite-backed Durable Object that
// stands in for one Cloudflare D1 database. Address by uuid via the
// LOCAL_D1 binding's idFromName(databaseId). DOs are auto-created on
// first access, so "createD1" in dev mode is just generating a uuid.
//
// Returns rows in {rows: unknown[][]} so the same call site that talks
// to the Cloudflare REST API in prod works unchanged in dev.
export class LocalD1Vault extends DurableObject {
  async exec(
    sql: string,
    params: unknown[] = [],
  ): Promise<{ rows: unknown[][] }> {
    const cursor = this.ctx.storage.sql.exec(
      sql,
      ...(params as (string | number | null)[]),
    );
    const rows: unknown[][] = [];
    for (const row of cursor) {
      rows.push(Object.values(row as Record<string, unknown>));
    }
    return { rows };
  }

  async dump(tables: string[]): Promise<{ sql: string }> {
    return { sql: buildSqlDump(this.ctx.storage.sql, tables) };
  }
}

function buildSqlDump(sql: SqlStorage, tables: string[]): string {
  const statements = [
    "PRAGMA foreign_keys=OFF;",
    "BEGIN TRANSACTION;",
  ];

  for (const table of tables) {
    statements.push(...schemaStatements(sql, table));
    statements.push(...insertStatements(sql, table));
  }

  statements.push("COMMIT;", "PRAGMA foreign_keys=ON;");
  return `${statements.join("\n")}\n`;
}

function schemaStatements(sql: SqlStorage, table: string): string[] {
  const rows = [
    ...sql.exec<{ type: string; name: string; sql: string | null }>(
      `SELECT type, name, sql
       FROM sqlite_master
       WHERE tbl_name = ? AND sql IS NOT NULL
         AND type IN ('table', 'index', 'trigger')
       ORDER BY CASE type
         WHEN 'table' THEN 0
         WHEN 'index' THEN 1
         ELSE 2
       END, name`,
      table,
    ),
  ];
  return rows.flatMap((row) => (row.sql ? [`${row.sql};`] : []));
}

function insertStatements(sql: SqlStorage, table: string): string[] {
  const columns = [
    ...sql.exec<{ name: string }>(`PRAGMA table_info(${quoteIdentifier(table)})`),
  ].map((row) => row.name);
  if (columns.length === 0) return [];

  const selectList = columns.map(quoteIdentifier).join(", ");
  const rows = [
    ...sql.exec<Record<string, SqlStorageValue>>(
      `SELECT ${selectList} FROM ${quoteIdentifier(table)}`,
    ),
  ];
  if (rows.length === 0) return [];

  const columnList = columns.map(quoteIdentifier).join(", ");
  return rows.map((row) => {
    const values = columns.map((column) => sqlLiteral(row[column])).join(", ");
    return `INSERT INTO ${quoteIdentifier(table)} (${columnList}) VALUES (${values});`;
  });
}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function sqlLiteral(value: unknown): string {
  if (value == null) return "NULL";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "NULL";
    return String(value);
  }
  if (typeof value === "bigint") return String(value);
  if (typeof value === "boolean") return value ? "1" : "0";
  if (value instanceof ArrayBuffer) return blobLiteral(new Uint8Array(value));
  if (ArrayBuffer.isView(value)) {
    return blobLiteral(
      new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
    );
  }
  return `'${String(value).replaceAll("'", "''")}'`;
}

function blobLiteral(bytes: Uint8Array): string {
  const hex = [...bytes]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `X'${hex}'`;
}
