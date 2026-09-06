import { reset } from "cloudflare:test";
import { afterEach, beforeEach } from "vitest";
import { drainTestBackgroundWork } from "../src/test-worker";
import { withTestAdmin } from "./postgres-helpers";

beforeEach(async () => {
  // workerd's storage reset does not isolate an external PostgreSQL database.
  await drainTestBackgroundWork();
  await reset();
  await withTestAdmin(async (client) => {
    const { rows: tables } = await client.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
    );
    const names = tables.map(
      ({ tablename }) => `"${tablename.replaceAll('"', '""')}"`,
    );
    if (names.length)
      await client.query(
        `TRUNCATE ${names.join(", ")} RESTART IDENTITY CASCADE`,
      );
  });
});

afterEach(drainTestBackgroundWork);
