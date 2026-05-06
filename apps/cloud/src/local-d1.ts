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
}
