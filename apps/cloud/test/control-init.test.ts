import { describe, expect, it } from "vitest";
import { controlStore } from "./postgres-helpers";
import { env } from "cloudflare:test";
import { PostgresStore } from "../src/lib/postgres";

async function selectNames(query: string): Promise<string[]> {
  const rows = await controlStore().sql.exec<{ name: string }>(query);
  return rows.map((row) => row.name);
}

describe("PostgreSQL init", () => {
  it("limits backoffice access to read-only usage and preserves tenant isolation", async () => {
    const tenants = ["a".repeat(64), "b".repeat(64)];
    for (const tenant of tenants) {
      const store = new PostgresStore(env.HYPERDRIVE, tenant);
      await store.sql.exec(
        "INSERT INTO usage_periods (id, period_start, period_end) VALUES ($1, $2, $3)",
        "same-id",
        "2026-06-01T00:00:00.000Z",
        "2026-07-01T00:00:00.000Z",
      );
      await store.sql.exec(
        "INSERT INTO projects (id, name) VALUES ($1, $2)",
        "same-project",
        "Private project",
      );
    }
    const tenantStore = new PostgresStore(env.HYPERDRIVE, tenants[0]);
    const ownRows = await tenantStore.sql.exec(
      "SELECT tenant_key FROM usage_periods",
    );
    expect(ownRows.map((row) => row.tenant_key)).toEqual([tenants[0]]);
    expect(
      await controlStore().sql.exec("SELECT id FROM usage_periods"),
    ).toHaveLength(0);

    const reader = controlStore();
    await reader.transaction(async () => {
      await reader.sql.exec("SET TRANSACTION READ ONLY");
      await reader.sql.exec("SET LOCAL app.backoffice_usage_read = 'on'");
      const [identity] = await reader.sql.exec("SELECT current_user AS role");
      expect(identity).toEqual({ role: "liaoran_app" });
      expect(
        await reader.sql.exec("SELECT id FROM usage_periods"),
      ).toHaveLength(2);
      expect(
        await reader.sql.exec("SELECT id FROM projects"),
      ).toHaveLength(0);
    });
    // The flag does not leak into subsequent transactions, even on this store.
    expect(
      await reader.sql.exec("SELECT id FROM usage_periods"),
    ).toHaveLength(0);
    await expect(
      reader.transaction(async () => {
        await reader.sql.exec("SET TRANSACTION READ ONLY");
        await reader.sql.exec("SET LOCAL app.backoffice_usage_read = 'on'");
        await reader.sql.exec("UPDATE usage_periods SET ai_credits_used = 0");
      }),
    ).rejects.toThrow();
    expect(
      await reader.sql.exec("SELECT id FROM usage_periods"),
    ).toHaveLength(0);
  });

  it("creates control and tenant tables from the production init SQL", async () => {
    const tables = await selectNames(
      "SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
    );
    expect(tables).toEqual(
      expect.arrayContaining([
        "account",
        "billing_provider_events",
        "billing_subscriptions",
        "push_installations",
        "session",
        "user",
        "user_entitlements",
        "usage_periods",
        "verification",
        "sandboxes",
        "sync_meta",
        "sync_ops",
        "tasks",
        "workspace_file_shares",
      ]),
    );
    expect(tables).not.toContain("user_usage_snapshots");
    expect(tables).not.toContain("device_push_tokens");
    expect(tables).not.toContain("push_installation_owners");
    expect(tables).not.toContain("d1_migrations");
    expect(tables).not.toContain("_migrations");

    const userColumns = await selectNames(
      "SELECT column_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'user'",
    );
    expect(userColumns).toContain("do_id");
    const entitlementColumns = await selectNames(
      "SELECT column_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'user_entitlements'",
    );
    expect(entitlementColumns).toContain("override_json");
    expect(entitlementColumns).not.toContain("quota_override_json");
    const usageColumns = await selectNames(
      "SELECT column_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'usage_periods'",
    );
    expect(usageColumns).not.toContain("control_snapshot_synced_at");

    expect(
      await selectNames(
        "SELECT indexname AS name FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'push_installations' ORDER BY indexname",
      ),
    ).toEqual([
      "push_installations_active_token_idx",
      "push_installations_id_unique",
      "push_installations_pkey",
      "push_installations_user_idx",
    ]);
  });

  it("enforces RLS for every tenant table and a restricted runtime role", async () => {
    const store = controlStore();
    const tables = await store.sql.exec<{
      name: string;
      enabled: boolean;
      forced: boolean;
    }>(
      "SELECT c.relname AS name, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_key')",
    );
    expect(tables.length).toBeGreaterThan(0);
    expect(tables.every((table) => table.enabled && table.forced)).toBe(true);
    const [role] = await store.sql.exec(
      "SELECT current_user AS name, rolsuper, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname = current_user",
    );
    expect(role).toEqual({
      name: "liaoran_app",
      rolsuper: false,
      rolbypassrls: false,
      rolcanlogin: false,
    });
  });
});
