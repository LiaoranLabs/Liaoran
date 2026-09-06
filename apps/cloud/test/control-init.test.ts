import { describe, expect, it } from "vitest";
import { controlStore } from "./postgres-helpers";

async function selectNames(query: string): Promise<string[]> {
  const rows = await controlStore().sql.exec<{ name: string }>(query);
  return rows.map((row) => row.name);
}

describe("PostgreSQL init", () => {
  it("creates control and tenant tables from the production init SQL", async () => {
    const tables = await selectNames(
      "SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
    );
    expect(tables).toEqual(
      expect.arrayContaining([
        "account",
        "billing_provider_events",
        "billing_subscriptions",
        "push_installation_owners",
        "session",
        "user",
        "user_entitlements",
        "user_usage_snapshots",
        "verification",
        "sandboxes",
        "sync_meta",
        "sync_ops",
        "tasks",
        "workspace_file_shares",
      ]),
    );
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

    expect(
      await selectNames(
        "SELECT indexname AS name FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'push_installation_owners' ORDER BY indexname",
      ),
    ).toEqual([
      "push_installation_owners_active_token_idx",
      "push_installation_owners_pkey",
      "push_installation_owners_user_idx",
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
