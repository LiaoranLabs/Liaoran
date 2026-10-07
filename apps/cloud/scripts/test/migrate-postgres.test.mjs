import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { test } from "node:test";
import pg from "pg";
import {
  migratePostgres,
  migrationsDirectory,
} from "../lib/postgres-migrations.mjs";

const exec = promisify(execFile);
const migrationEntries = JSON.parse(
  await readFile(new URL("meta/_journal.json", migrationsDirectory), "utf8"),
).entries;
const migrationTags = migrationEntries.map((entry) => entry.tag);
const migrationNames = migrationTags.map((tag) => `${tag}.sql`);
const followupTag = `${String(migrationTags.length).padStart(4, "0")}_followup`;
const sql = (tag) =>
  readFile(new URL(`${tag}.sql`, migrationsDirectory), "utf8");

async function fixture(run) {
  // Only random disposable databases; never fall back to DATABASE_URL.
  const adminUrl =
    process.env.TEST_POSTGRES_ADMIN_URL ??
    "postgres://liaoran:liaoran@host.docker.internal:5432/liaoran_test";
  const name = `liaoran_test_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const connectionString = url.toString();
  const admin = new pg.Client({ connectionString: adminUrl });
  const client = new pg.Client({ connectionString });
  let created = false;
  try {
    await admin.connect();
    await admin.query(`CREATE DATABASE "${name}"`);
    created = true;
    await client.connect();
    return await run({ client, connectionString });
  } finally {
    await client.end();
    if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    await admin.end();
  }
}

async function history(client) {
  return (
    await client.query(
      "SELECT hash, created_at, to_jsonb(m)->>'name' AS name FROM drizzle.__drizzle_migrations m ORDER BY id",
    )
  ).rows;
}

async function temporaryMigrations(run) {
  const path = await mkdtemp(join(tmpdir(), "liaoran-migrations-"));
  try {
    await cp(fileURLToPath(migrationsDirectory), path, { recursive: true });
    await run(pathToFileURL(`${path}/`));
  } finally {
    await rm(path, { recursive: true, force: true });
  }
}

test("fresh migration records every version and repeated execution does no DDL", () =>
  fixture(async ({ client, connectionString }) => {
    const first = await migratePostgres({ connectionString });
    assert.deepEqual(first.pending, migrationTags);
    const before = await history(client);
    assert.equal(before.length, migrationTags.length);
    assert.deepEqual(
      before.map((row) => row.name),
      migrationTags.map((tag) => `${tag}.sql`),
    );
    assert.equal(
      before[0].hash,
      createHash("sha256")
        .update(await sql("0000_init"))
        .digest("hex"),
    );
    const again = await migratePostgres({ connectionString });
    assert.deepEqual(again.pending, []);
    assert.deepEqual(await history(client), before);
    const {
      rows: [column],
    } = await client.query(
      "SELECT column_default FROM information_schema.columns WHERE table_name = 'agent_tasks' AND column_name = 'credit_multiplier'",
    );
    assert.equal(column.column_default, null);
    assert.deepEqual(
      (
        await client.query(
          "SELECT table_name, is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('ai_decisions', 'ai_usage_costs') AND column_name = 'pricing'",
        )
      ).rows,
      [{ table_name: "ai_usage_costs", is_nullable: "NO" }],
    );
    assert.deepEqual(
      (
        await client.query(
          "SELECT column_name FROM information_schema.columns WHERE table_name = 'agent_tasks' AND (column_name LIKE 'settled_%' OR column_name IN ('usage_settled_at', 'credits_accrued')) ORDER BY column_name",
        )
      ).rows.map((row) => row.column_name),
      [
        "settled_cache_read_tokens",
        "settled_cost",
        "settled_input_tokens",
        "settled_output_tokens",
        "usage_settled_at",
      ],
    );
  }));

test("Decision export returns only the requested tenant's captured input and rejects legacy rows", () =>
  fixture(async ({ client, connectionString }) => {
    await migratePostgres({ connectionString });
    const debug = {
      request: { provider: "cloudflare", model: "@cf/cloudflare/clef", baseUrl: "https://example.com/client/v4/accounts/test/ai", input: { state: { task: { title: "Captured task" } }, questions: {} } },
      response: { model: "clef-test", answers: {} },
    };
    await client.query(
      `INSERT INTO ai_decisions (tenant_key, id, task_id, trigger_at, input_hash, rules_version, provider, model, debug)
       VALUES ('owner', 'captured', 'task', '2026-09-26T00:00:00Z', 'hash', 'v4', 'cloudflare', '@cf/cloudflare/clef', $1),
              ('other', 'captured', 'task', '2026-09-26T00:00:00Z', 'hash', 'v4', 'cloudflare', '@cf/cloudflare/clef', '{"request":{"secret":"other tenant"}}'),
              ('owner', 'legacy', 'old-task', '2026-09-26T00:00:00Z', 'hash', 'v4', 'cloudflare', '@cf/cloudflare/clef', NULL)`,
      [JSON.stringify(debug)],
    );
    const path = await mkdtemp(join(tmpdir(), "liaoran-decision-export-"));
    const cli = fileURLToPath(new URL("../ai-decision-debug.ts", import.meta.url));
    const output = join(path, "decision.json");
    const run = (tenant, id, file) => exec(process.execPath, [cli, "export", "--tenant", tenant, "--decision", id, "--out", file], {
      env: { ...process.env, DATABASE_URL: connectionString, AI_PROVIDER: "" },
    });
    try {
      await run("owner", "captured", output);
      const exported = JSON.parse(await readFile(output, "utf8"));
      assert.deepEqual(exported.request, debug.request);
      assert.deepEqual(exported.response, debug.response);
      assert.equal(exported.decision.id, "captured");
      await assert.rejects(run("missing", "captured", join(path, "missing.json")), /Decision not found/);
      await assert.rejects(run("owner", "legacy", join(path, "legacy.json")), /No request was captured/);
    } finally {
      await rm(path, { recursive: true, force: true });
    }
  }));

test("enforces one owner and one cost per decision within each tenant", () =>
  fixture(async ({ client, connectionString }) => {
    await migratePostgres({ connectionString });
    await client.query(`
      INSERT INTO ai_usage_costs (tenant_key, id, decision_id, provider, model, cost_usd, pricing)
      VALUES ('existing', 'paid', 'paid', 'cloudflare', '@cf/cloudflare/clef', 0.0042, '{}'),
             ('other', 'paid', 'paid', 'cloudflare', '@cf/cloudflare/clef', 0.042, '{}');
      INSERT INTO ai_usage_costs (tenant_key, id, agent_task_id, provider, model, cost_usd, pricing)
      VALUES ('existing', 'call-1', 'run', 'openrouter', 'model', 0.01, '{}'),
             ('existing', 'call-2', 'run', 'openrouter', 'model', 0.02, '{}');
    `);
    for (const [agentTaskId, decisionId, code] of [
      [null, null, "23514"],
      ["run", "paid", "23514"],
      [null, "paid", "23505"],
    ]) {
      await assert.rejects(
        client.query(
          `
        INSERT INTO ai_usage_costs (tenant_key, id, agent_task_id, decision_id, provider, model, pricing)
        VALUES ('existing', $1, $2, $3, 'cloudflare', '@cf/cloudflare/clef', '{}')
      `,
          [randomUUID(), agentTaskId, decisionId],
        ),
        { code },
      );
    }
    await client.query(
      `BEGIN; SET LOCAL ROLE liaoran_app; SET LOCAL app.tenant_key = 'other'`,
    );
    assert.deepEqual(
      (await client.query("SELECT tenant_key, decision_id FROM ai_usage_costs"))
        .rows,
      [{ tenant_key: "other", decision_id: "paid" }],
    );
    await client.query(`
      INSERT INTO ai_usage_costs (id, agent_task_id, provider, model, pricing)
      VALUES ('call-1', 'same-run', 'cloudflare', 'model', '{}'), ('call-2', 'same-run', 'cloudflare', 'model', '{}');
      INSERT INTO ai_usage_costs (id, decision_id, provider, model, pricing)
      VALUES ('decision-new', 'new', 'cloudflare', '@cf/cloudflare/clef', '{}');
      COMMIT;
    `);
  }));

test("recognizes SQL already applied manually without replaying it", () =>
  fixture(async ({ client, connectionString }) => {
    await client.query(await sql("0000_init"));
    const { rows: before } = await client.query(
      "SELECT relname, oid FROM pg_class WHERE relname LIKE 'agent_tasks%' ORDER BY relname",
    );
    const result = await migratePostgres({ connectionString });
    assert.deepEqual(result.recognized, ["0000_init"]);
    assert.deepEqual(result.pending, migrationTags.slice(1));
    assert.equal((await history(client)).length, migrationTags.length);
    assert.equal((await history(client))[0].name, "0000_init.sql");
    assert.deepEqual(
      (
        await client.query(
          "SELECT relname, oid FROM pg_class WHERE relname LIKE 'agent_tasks%' ORDER BY relname",
        )
      ).rows,
      before,
    );
  }));

test("status on fresh and untracked databases never creates migration flags", () =>
  fixture(async ({ client, connectionString }) => {
    assert.equal(
      (await migratePostgres({ connectionString, status: true })).pending
        .length,
      migrationTags.length,
    );
    await client.query(await sql("0000_init"));
    const result = await migratePostgres({ connectionString, status: true });
    assert.deepEqual(result.recognized, ["0000_init"]);
    assert.deepEqual(result.pending, migrationTags.slice(1));
    assert.equal(
      (
        await client.query(
          "SELECT to_regclass('drizzle.__drizzle_migrations') AS marker",
        )
      ).rows[0].marker,
      null,
    );
  }));

test("upgrades recorded 0000 databases while preserving usage and enforcing new table permissions", () =>
  fixture(async ({ client, connectionString }) => {
    await client.query(await sql("0000_init"));
    await seedSupersededHistory(client, [
      {
        ...migrationEntries[0],
        hash: createHash("sha256")
          .update(await sql("0000_init"))
          .digest("hex"),
      },
    ]);
    await client.query(`BEGIN; SET LOCAL ROLE liaoran_app; SET LOCAL app.tenant_key = 'existing';
      INSERT INTO usage_periods (id, period_start, period_end) VALUES ('existing-period', '1970-01-01T00:00:00.000Z', '2100-01-01T00:00:00.000Z');
      INSERT INTO agent_tasks (id, agent_id, total_cost, settled_cost, credits_charged)
      VALUES ('old', 'agent', 0.01, 0.01, 0.012), ('unsettled', 'agent', 1, 0, 0);
      INSERT INTO agent_tasks (id, agent_id, usage_settled_at)
      VALUES ('settled-free', 'agent', '2026-09-11T00:00:00.000Z');
      INSERT INTO agent_tasks (id, agent_id, settled_input_tokens)
      VALUES ('settled-tokens', 'agent', 1000);
      SET LOCAL app.tenant_key = 'other';
      INSERT INTO agent_tasks (id, agent_id, total_cost, settled_cost, credits_charged)
      VALUES ('old', 'agent', 1, 1, 1); COMMIT`);
    const { rows: objects } = await client.query(
      "SELECT oid FROM pg_class WHERE oid = 'agent_tasks'::regclass",
    );
    const result = await migratePostgres({ connectionString });
    assert.deepEqual(result.recorded, ["0000_init"]);
    assert.deepEqual(result.pending, migrationTags.slice(1));
    assert.deepEqual(result.named, ["0000_init.sql"]);
    assert.deepEqual(
      (await history(client)).map((row) => row.name),
      migrationNames,
    );
    assert.deepEqual(
      (
        await client.query(
          "SELECT oid FROM pg_class WHERE oid = 'agent_tasks'::regclass",
        )
      ).rows,
      objects,
    );
    await client.query(
      "BEGIN; SET LOCAL ROLE liaoran_app; SET LOCAL app.tenant_key = 'existing'",
    );
    assert.deepEqual(
      (
        await client.query(
          "SELECT total_cost, credits_charged, credit_multiplier, deleted_at FROM agent_tasks WHERE id = 'old'",
        )
      ).rows,
      [
        {
          total_cost: 0.01,
          credits_charged: 0.012,
          credit_multiplier: 1,
          deleted_at: null,
        },
      ],
    );
    assert.deepEqual(
      (
        await client.query(`SELECT id, credit_multiplier FROM agent_tasks
        WHERE id <> 'old' ORDER BY id`)
      ).rows,
      [
        { id: "settled-free", credit_multiplier: 1 },
        { id: "settled-tokens", credit_multiplier: 1 },
        { id: "unsettled", credit_multiplier: 1 },
      ],
    );
    await client.query(`INSERT INTO ai_usage_costs (id, agent_task_id, provider, model, cost_usd, pricing)
      VALUES ('usage', 'old', 'openrouter', 'model', 0.01, '{}');
      INSERT INTO ai_models (id, provider, model, source, pricing, fetched_at)
      VALUES ('price', 'openrouter', 'model', 'openrouter', '{"endpoints":[]}', '2026-09-11T00:00:00.000Z');
      SET LOCAL app.tenant_key = 'other'`);
    assert.deepEqual(
      (await client.query("SELECT * FROM ai_usage_costs")).rows,
      [],
    );
    assert.deepEqual(
      (
        await client.query(
          "SELECT total_cost, settled_cost, credits_charged, credit_multiplier FROM agent_tasks WHERE id = 'old'",
        )
      ).rows,
      [
        {
          total_cost: 1,
          settled_cost: 1,
          credits_charged: 1,
          credit_multiplier: 1,
        },
      ],
    );
    await assert.rejects(
      client.query(
        "UPDATE ai_models SET source = 'changed' WHERE id = 'price'",
      ),
      /permission denied/,
    );
    await client.query("ROLLBACK");
    assert.equal(
      (
        await client.query(
          "SELECT relforcerowsecurity FROM pg_class WHERE oid = 'ai_usage_costs'::regclass",
        )
      ).rows[0].relforcerowsecurity,
      true,
    );
  }));

test("failed 0001 upgrade leaves a recorded 0000 database intact", () =>
  fixture(async ({ client, connectionString }) => {
    await client.query(await sql("0000_init"));
    await seedSupersededHistory(client, [
      {
        ...migrationEntries[0],
        hash: createHash("sha256")
          .update(await sql("0000_init"))
          .digest("hex"),
      },
    ]);
    const before = await history(client);
    await temporaryMigrations(async (directory) => {
      const file = new URL("0001_ai_usage.sql", directory);
      await writeFile(file, `${await readFile(file, "utf8")}\nSELECT 1 / 0;\n`);
      await assert.rejects(
        migratePostgres({ connectionString, directory }),
        /division by zero/,
      );
    });
    assert.deepEqual(await history(client), before);
    assert.equal(
      (await client.query("SELECT to_regclass('public.ai_models') AS model"))
        .rows[0].model,
      null,
    );
    await assert.rejects(
      client.query("SELECT credit_multiplier FROM agent_tasks"),
      /column "credit_multiplier" does not exist/,
    );
    assert.deepEqual(
      (await migratePostgres({ connectionString })).pending,
      migrationTags.slice(1),
    );
  }));

test("upgrades old tracking tables and backfills names without replaying SQL or changing verified markers", () =>
  fixture(async ({ client, connectionString }) => {
    await migratePostgres({ connectionString });
    await client.query(
      "ALTER TABLE drizzle.__drizzle_migrations DROP COLUMN name",
    );
    const before = await history(client);
    const { rows: objects } = await client.query(
      "SELECT relname, oid FROM pg_class WHERE relnamespace = 'public'::regnamespace ORDER BY oid",
    );
    const marker = () =>
      client.query(
        "SELECT id, hash, created_at FROM drizzle.__drizzle_migrations ORDER BY id",
      );
    const { rows: markers } = await marker();
    const status = await migratePostgres({ connectionString, status: true });
    assert.deepEqual(status.pending, []);
    assert.deepEqual(await history(client), before);
    await assert.rejects(
      client.query("SELECT name FROM drizzle.__drizzle_migrations"),
      /column "name" does not exist/,
    );

    const result = await migratePostgres({ connectionString });
    assert.deepEqual(result.pending, []);
    assert.deepEqual(result.named, migrationNames);
    assert.equal((await history(client))[0].name, "0000_init.sql");
    assert.deepEqual((await marker()).rows, markers);
    assert.deepEqual(
      (
        await client.query(
          "SELECT relname, oid FROM pg_class WHERE relnamespace = 'public'::regnamespace ORDER BY oid",
        )
      ).rows,
      objects,
    );
    const { rows: named } = await client.query(
      "SELECT xmin::text, name FROM drizzle.__drizzle_migrations",
    );
    assert.deepEqual((await migratePostgres({ connectionString })).named, []);
    assert.deepEqual(
      (
        await client.query(
          "SELECT xmin::text, name FROM drizzle.__drizzle_migrations",
        )
      ).rows,
      named,
    );

    // Standard Drizzle writers can leave this optional metadata null.
    await client.query("UPDATE drizzle.__drizzle_migrations SET name = NULL");
    assert.deepEqual(
      (await migratePostgres({ connectionString })).named,
      migrationNames,
    );
    assert.equal((await history(client))[0].name, "0000_init.sql");
  }));

test("rolls back the filename column upgrade when pending SQL fails", () =>
  fixture(async ({ client, connectionString }) => {
    await migratePostgres({ connectionString });
    await client.query(
      "ALTER TABLE drizzle.__drizzle_migrations DROP COLUMN name",
    );
    const before = await history(client);
    await temporaryMigrations(async (directory) => {
      await appendMigration(directory, "SELECT 1 / 0");
      await assert.rejects(
        migratePostgres({ connectionString, directory }),
        /division by zero/,
      );
    });
    assert.deepEqual(await history(client), before);
    await assert.rejects(
      client.query("SELECT name FROM drizzle.__drizzle_migrations"),
      /column "name" does not exist/,
    );
  }));

test("refuses partially applied schemas and missing RLS protection without recording flags", () =>
  fixture(async ({ client, connectionString }) => {
    await client.query(await sql("0000_init"));
    await client.query("CREATE TABLE unexpected_partial_table (id text)");
    await assert.rejects(
      migratePostgres({ connectionString }),
      /does not match the complete 0000_init schema/,
    );
    await client.query(
      "DROP TABLE unexpected_partial_table; ALTER TABLE agent_tasks NO FORCE ROW LEVEL SECURITY",
    );
    await assert.rejects(
      migratePostgres({ connectionString }),
      /does not match the complete 0000_init schema/,
    );
    assert.equal(
      (
        await client.query(
          "SELECT to_regclass('drizzle.__drizzle_migrations') AS marker",
        )
      ).rows[0].marker,
      null,
    );
  }));

test("rejects changed SQL and unknown or incomplete migration history", () =>
  fixture(async ({ client, connectionString }) => {
    await migratePostgres({ connectionString });
    const before = await history(client);
    await temporaryMigrations(async (directory) => {
      const file = new URL("0000_init.sql", directory);
      await writeFile(
        file,
        `${await readFile(file, "utf8")}\n-- changed after application\n`,
      );
      await assert.rejects(
        migratePostgres({ connectionString, directory }),
        /checksum mismatch/,
      );
    });
    assert.deepEqual(await history(client), before);
    await client.query(
      "INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('unknown', 9999999999999)",
    );
    await assert.rejects(
      migratePostgres({ connectionString }),
      /unknown or out of order/,
    );
  }));

test("rolls back all pending SQL and migration flags when a migration fails", () =>
  fixture(async ({ client, connectionString }) => {
    await temporaryMigrations(async (directory) => {
      const file = new URL("0000_init.sql", directory);
      await writeFile(file, `${await readFile(file, "utf8")}\nSELECT 1 / 0;\n`);
      await assert.rejects(
        migratePostgres({ connectionString, directory }),
        /division by zero/,
      );
    });
    assert.equal(
      (
        await client.query(
          "SELECT to_regclass('public.agent_tasks') AS tasks, to_regclass('drizzle.__drizzle_migrations') AS marker",
        )
      ).rows[0].tasks,
      null,
    );
    assert.equal(
      (
        await client.query(
          "SELECT to_regclass('drizzle.__drizzle_migrations') AS marker",
        )
      ).rows[0].marker,
      null,
    );
    assert.equal(
      (await migratePostgres({ connectionString })).pending.length,
      migrationTags.length,
    );
  }));

test("serializes concurrent runners so each version is recorded once", () =>
  fixture(async ({ client, connectionString }) => {
    const results = await Promise.all([
      migratePostgres({ connectionString }),
      migratePostgres({ connectionString }),
    ]);
    assert.deepEqual(results.map((r) => r.pending.length).sort(), [
      0,
      migrationTags.length,
    ]);
    assert.equal((await history(client)).length, migrationTags.length);
  }));

test("CLI uses local override, status is read-only, and db:init writes flags", () =>
  fixture(async ({ client, connectionString }) => {
    const migrate = fileURLToPath(
      new URL("../migrate-postgres.mjs", import.meta.url),
    );
    const initialize = fileURLToPath(
      new URL("../init-postgres.mjs", import.meta.url),
    );
    const env = {
      ...process.env,
      DATABASE_URL: connectionString,
      CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE:
        connectionString,
    };
    const status = await exec(
      process.execPath,
      [migrate, "--local", "--status"],
      { env },
    );
    assert.ok(status.stdout.includes(`Pending: ${migrationTags.join(", ")}`));
    assert.equal(
      (
        await client.query(
          "SELECT to_regclass('drizzle.__drizzle_migrations') AS marker",
        )
      ).rows[0].marker,
      null,
    );
    await exec(process.execPath, [initialize], { env });
    assert.equal((await history(client)).length, migrationTags.length);
    await assert.rejects(
      exec(process.execPath, [initialize], { env }),
      (error) => error.code === 1 && /already initialized/.test(error.stderr),
    );
    assert.match(
      (await exec(process.execPath, [migrate], { env })).stdout,
      /Database is up to date/,
    );
  }));

const supersededHistories = JSON.parse(
  await readFile(
    new URL("../lib/postgres-superseded-history.json", import.meta.url),
    "utf8",
  ),
);

const superseded = supersededHistories[0];

async function seedSupersededHistory(client, records = superseded) {
  await client.query(`CREATE SCHEMA drizzle;
    CREATE TABLE drizzle.__drizzle_migrations (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint)`);
  for (const entry of records)
    await client.query(
      "INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)",
      [entry.hash, entry.when],
    );
}

async function appendMigration(directory, statement) {
  const path = new URL("meta/_journal.json", directory);
  const journal = JSON.parse(await readFile(path, "utf8"));
  journal.entries.push({
    idx: journal.entries.length,
    version: "7",
    tag: followupTag,
    when: journal.entries.at(-1).when + 1,
    breakpoints: true,
  });
  await writeFile(path, JSON.stringify(journal));
  await writeFile(new URL(`${followupTag}.sql`, directory), statement);
}

for (const draftHistory of supersededHistories)
  test(`adopts completed draft history ${draftHistory.map((m) => m.tag).join(", ")} without changing business records`, () =>
    fixture(async ({ client, connectionString }) => {
      await client.query(await sql("0000_init"));
      await client.query(await sql("0001_ai_usage"));
      await seedSupersededHistory(client, draftHistory);
      await client.query(`BEGIN; SET LOCAL ROLE liaoran_app; SET LOCAL app.tenant_key = 'legacy';
      INSERT INTO agent_tasks (id, agent_id, total_cost, settled_cost, credits_charged, credit_multiplier, deleted_at)
      VALUES ('old', 'agent', 0.01, 0.01, 0.012, 1.2, '2026-09-11T01:00:00.000Z');
      INSERT INTO ai_models (id, provider, model, source, pricing, fetched_at)
      VALUES ('price', 'openrouter', 'model', 'openrouter', '{"endpoints":[]}', '2026-09-11T01:00:00.000Z');
      COMMIT`);
      const before = await history(client);
      const { rows: objects } = await client.query(
        "SELECT relname, oid FROM pg_class WHERE relnamespace = 'public'::regnamespace ORDER BY oid",
      );
      const { rows: prices } = await client.query("SELECT * FROM ai_models");
      const status = await migratePostgres({ connectionString, status: true });
      assert.deepEqual(status.rebaselined, migrationTags.slice(0, 2));
      assert.deepEqual(status.pending, migrationTags.slice(2));
      assert.deepEqual(await history(client), before);
      const result = await migratePostgres({ connectionString });
      assert.deepEqual(result.rebaselined, migrationTags.slice(0, 2));
      assert.equal((await history(client)).length, migrationTags.length);
      assert.equal((await history(client))[0].name, "0000_init.sql");
      assert.deepEqual(
        (
          await client.query(
            "SELECT relname, oid FROM pg_class WHERE relnamespace = 'public'::regnamespace ORDER BY oid",
          )
        ).rows.filter((row) =>
          objects.some((before) => before.oid === row.oid),
        ),
        objects,
      );
      assert.deepEqual(
        (await client.query("SELECT * FROM ai_models")).rows,
        prices,
      );
      await client.query(
        "BEGIN; SET LOCAL ROLE liaoran_app; SET LOCAL app.tenant_key = 'legacy'",
      );
      assert.deepEqual(
        (
          await client.query(
            "SELECT total_cost, credits_charged, credit_multiplier, deleted_at FROM agent_tasks WHERE id = 'old'",
          )
        ).rows,
        [
          {
            total_cost: 0.01,
            credits_charged: 0.012,
            credit_multiplier: 1.2,
            deleted_at: "2026-09-11T01:00:00.000Z",
          },
        ],
      );
      await client.query("COMMIT");
      assert.equal(
        (await migratePostgres({ connectionString })).rebaselined,
        null,
      );
    }));

test("rejects incomplete/changed pre-release history and schema drift without replacing markers", () =>
  fixture(async ({ client, connectionString }) => {
    await client.query(await sql("0000_init"));
    await client.query(await sql("0001_ai_usage"));
    await seedSupersededHistory(client, superseded.slice(0, -1));
    await assert.rejects(
      migratePostgres({ connectionString }),
      /unknown or out of order/,
    );
    assert.equal((await history(client)).length, 3);
    const last = superseded.at(-1);
    await client.query(
      "INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('modified', $1)",
      [last.when],
    );
    await assert.rejects(
      migratePostgres({ connectionString }),
      /unknown or out of order/,
    );
    await client.query(
      "UPDATE drizzle.__drizzle_migrations SET hash = $1 WHERE hash = 'modified'",
      [last.hash],
    );
    await client.query("ALTER TABLE agent_tasks DROP COLUMN deleted_at");
    const before = await history(client);
    await assert.rejects(
      migratePostgres({ connectionString }),
      /does not match the complete 0001_ai_usage schema/,
    );
    assert.deepEqual(await history(client), before);
  }));

test("future migrations remain sequential and do not get inferred from the baseline schema", () =>
  fixture(async ({ client, connectionString }) => {
    await client.query(await sql("0000_init"));
    await temporaryMigrations(async (directory) => {
      await appendMigration(
        directory,
        "CREATE TABLE followup (id text PRIMARY KEY)",
      );
      const result = await migratePostgres({ connectionString, directory });
      assert.deepEqual(result.recognized, ["0000_init"]);
      assert.deepEqual(result.pending, [
        ...migrationTags.slice(1),
        followupTag,
      ]);
      assert.equal((await history(client)).length, migrationTags.length + 1);
      assert.deepEqual(
        (await history(client)).map((row) => row.name),
        [...migrationNames, `${followupTag}.sql`],
      );
      assert.deepEqual(
        (await migratePostgres({ connectionString, directory })).pending,
        [],
      );
    });
  }));

test("rolls back marker consolidation when a subsequent migration fails", () =>
  fixture(async ({ client, connectionString }) => {
    await client.query(await sql("0000_init"));
    await client.query(await sql("0001_ai_usage"));
    await seedSupersededHistory(client);
    const before = await history(client);
    await temporaryMigrations(async (directory) => {
      await appendMigration(
        directory,
        "CREATE TABLE followup (id text PRIMARY KEY); SELECT 1 / 0",
      );
      await assert.rejects(
        migratePostgres({ connectionString, directory }),
        /division by zero/,
      );
    });
    assert.deepEqual(await history(client), before);
    assert.equal(
      (await client.query("SELECT to_regclass('public.followup') AS followup"))
        .rows[0].followup,
      null,
    );
  }));
