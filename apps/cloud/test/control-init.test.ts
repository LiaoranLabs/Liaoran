import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

async function selectNames(query: string): Promise<string[]> {
  const result = await env.liaoran_control
    .prepare(query)
    .all<{ name: string }>();
  return result.results.map((row) => row.name);
}

describe("control D1 init", () => {
  it("creates the final schema from the single init migration", async () => {
    expect(
      await selectNames("SELECT name FROM d1_migrations ORDER BY id"),
    ).toEqual(["0000_init.sql"]);

    const tables = await selectNames(
      `SELECT name
       FROM sqlite_master
       WHERE type = 'table'
         AND name NOT LIKE 'sqlite_%'
         AND name NOT LIKE '_cf_%'
       ORDER BY name`,
    );
    expect(tables).toEqual([
      "account",
      "billing_provider_events",
      "billing_subscriptions",
      "d1_migrations",
      "push_installation_owners",
      "session",
      "user",
      "user_entitlements",
      "user_usage_snapshots",
      "verification",
    ]);
    expect(tables).not.toContain("sandboxes");

    const userColumns = await selectNames(
      "SELECT name FROM pragma_table_info('user') ORDER BY cid",
    );
    expect(userColumns).toContain("do_id");

    const entitlementColumns = await selectNames(
      "SELECT name FROM pragma_table_info('user_entitlements') ORDER BY cid",
    );
    expect(entitlementColumns).toContain("override_json");
    expect(entitlementColumns).not.toContain("quota_override_json");

    expect(
      await selectNames(
        `SELECT name
         FROM sqlite_master
         WHERE type = 'index'
           AND tbl_name = 'push_installation_owners'
           AND name NOT LIKE 'sqlite_autoindex_%'
         ORDER BY name`,
      ),
    ).toEqual([
      "push_installation_owners_active_token_idx",
      "push_installation_owners_user_idx",
    ]);
  });
});
