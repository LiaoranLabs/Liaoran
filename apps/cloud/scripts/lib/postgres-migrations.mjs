import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import pg from "pg";
import { connectionStringFor } from "./postgres-connection.mjs";
import { detectBaselineVersion } from "./postgres-baseline.mjs";

export const migrationsDirectory = new URL(
  "../../migrations/postgres/",
  import.meta.url,
);

async function loadMigrations(directory) {
  const journal = JSON.parse(
    await readFile(new URL("meta/_journal.json", directory), "utf8"),
  );
  if (
    journal.dialect !== "postgresql" ||
    !Array.isArray(journal.entries) ||
    !journal.entries.length
  )
    throw new Error("Invalid PostgreSQL migration journal");
  const migrations = [];
  for (const entry of journal.entries) {
    if (
      entry.idx !== migrations.length ||
      !entry.tag.startsWith(`${String(entry.idx).padStart(4, "0")}_`) ||
      !/^\d{4}_[a-z0-9_]+$/.test(entry.tag) ||
      !Number.isSafeInteger(entry.when) ||
      (migrations.length && entry.when <= migrations.at(-1).when)
    )
      throw new Error(
        "Migration journal must have consecutive indexes and increasing timestamps",
      );
    const sql = await readFile(new URL(`${entry.tag}.sql`, directory), "utf8");
    migrations.push({
      ...entry,
      sql,
      hash: createHash("sha256").update(sql).digest("hex"),
    });
  }
  const files = (await readdir(directory))
    .filter((name) => name.endsWith(".sql"))
    .sort();
  if (
    JSON.stringify(files) !==
    JSON.stringify(migrations.map((m) => `${m.tag}.sql`).sort())
  )
    throw new Error("SQL files and migration journal disagree");
  return migrations;
}

/** Extends Drizzle's tracking format with filenames, locking and checksum validation. */
export async function migratePostgres({
  connectionString,
  directory = migrationsDirectory,
  status = false,
  freshOnly = false,
}) {
  const migrations = await loadMigrations(directory);
  const client = new pg.Client({
    connectionString,
    connectionTimeoutMillis: 10_000,
  });
  try {
    await client.connect();
    await client.query(status ? "BEGIN READ ONLY" : "BEGIN");
    await client.query(
      "SET LOCAL search_path = public, pg_catalog; SET LOCAL lock_timeout = '30s'",
    );
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('liaoran:postgres-migrations', 0))",
    );
    const {
      rows: [database],
    } = await client.query(
      "SELECT current_database() AS name, to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS tracked",
    );
    const applied = database.tracked
      ? (
          await client.query(
            "SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at, id",
          )
        ).rows
      : [];
    const supersededHistories = JSON.parse(
      await readFile(
        new URL("./postgres-superseded-history.json", import.meta.url),
        "utf8",
      ),
    );
    const superseded = supersededHistories.find(
      (history) =>
        applied.length === history.length &&
        history.every(
          (entry, index) =>
            entry.hash === applied[index].hash &&
            String(entry.when) === String(applied[index].created_at),
        ),
    );
    const rebaselined =
      migrations[0].tag === "0000_init" &&
      migrations[1]?.tag === "0001_ai_usage" &&
      Boolean(superseded);
    const recognizeBaseline = (tag = "0000_init") =>
      detectBaselineVersion(
        client,
        migrations,
        async (migration) =>
          JSON.parse(
            await readFile(
              new URL(
                `meta/${String(migration.idx).padStart(4, "0")}_snapshot.json`,
                directory,
              ),
              "utf8",
            ),
          ),
        tag,
      );
    if (rebaselined) {
      // Only exact completed draft histories can have their markers replaced, and
      // only after validating the final schema, RLS policies and runtime grants.
      if ((await recognizeBaseline("0001_ai_usage")) !== 2)
        throw new Error(
          "Draft migration history does not match the 0001_ai_usage schema",
        );
    } else {
      for (const [index, row] of applied.entries()) {
        const expected = migrations[index];
        if (!expected || String(row.created_at) !== String(expected.when))
          throw new Error(
            "Database migration history is unknown or out of order; reconcile its migration history before upgrading",
          );
        if (row.hash !== expected.hash)
          throw new Error(
            `Applied migration ${expected.tag} has changed (checksum mismatch); restore the original file and add a new migration`,
          );
      }
    }
    const recognized = applied.length ? 0 : await recognizeBaseline();
    const count = rebaselined ? 2 : applied.length || recognized;
    if (freshOnly && count)
      throw new Error(
        "Database is already initialized; use db:migrate to upgrade it",
      );
    const result = {
      database: database.name,
      recorded: rebaselined
        ? superseded.map((m) => m.tag)
        : migrations.slice(0, applied.length).map((m) => m.tag),
      rebaselined: rebaselined
        ? migrations.slice(0, count).map((m) => m.tag)
        : null,
      recognized: migrations.slice(0, recognized).map((m) => m.tag),
      pending: migrations.slice(count).map((m) => m.tag),
      named: [],
    };
    if (!status) {
      await client.query(`CREATE SCHEMA IF NOT EXISTS drizzle;
        CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (
          id serial PRIMARY KEY, hash text NOT NULL, created_at bigint, name text
        );
        ALTER TABLE drizzle.__drizzle_migrations ADD COLUMN IF NOT EXISTS name text`);
      if (rebaselined) {
        await client.query("DELETE FROM drizzle.__drizzle_migrations");
        for (const migration of migrations.slice(0, count)) {
          await client.query(
            "INSERT INTO drizzle.__drizzle_migrations (hash, created_at, name) VALUES ($1, $2, $3)",
            [migration.hash, migration.when, `${migration.tag}.sql`],
          );
        }
      } else {
        // Filenames are descriptive metadata derived from verified hashes and
        // timestamps. Keep the column nullable for standard Drizzle writers.
        for (const migration of migrations.slice(0, applied.length)) {
          const name = `${migration.tag}.sql`;
          const { rowCount } = await client.query(
            "UPDATE drizzle.__drizzle_migrations SET name = $3 WHERE hash = $1 AND created_at = $2 AND name IS DISTINCT FROM $3",
            [migration.hash, migration.when, name],
          );
          if (rowCount) result.named.push(name);
        }
      }
      for (const migration of migrations.slice(0, recognized)) {
        await client.query(
          "INSERT INTO drizzle.__drizzle_migrations (hash, created_at, name) VALUES ($1, $2, $3)",
          [migration.hash, migration.when, `${migration.tag}.sql`],
        );
      }
      for (const migration of migrations.slice(count)) {
        await client.query(migration.sql);
        await client.query(
          "INSERT INTO drizzle.__drizzle_migrations (hash, created_at, name) VALUES ($1, $2, $3)",
          [migration.hash, migration.when, `${migration.tag}.sql`],
        );
      }
    }
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function runMigrationCli({ freshOnly = false } = {}) {
  try {
    const args = process.argv.slice(2);
    if (args.some((arg) => !["--local", "--status"].includes(arg)))
      throw new Error("Usage: db:migrate [--local] [--status]");
    const status = args.includes("--status");
    const result = await migratePostgres({
      connectionString: await connectionStringFor(args.includes("--local")),
      status,
      freshOnly,
    });
    console.log(`Database: ${result.database}`);
    if (status) {
      console.log(`Recorded: ${result.recorded.join(", ") || "none"}`);
      console.log(
        `Recognized without records: ${result.recognized.join(", ") || "none"}`,
      );
      if (result.rebaselined)
        console.log(
          `Will replace draft migration records with: ${result.rebaselined.join(", ")}`,
        );
      console.log(`Pending: ${result.pending.join(", ") || "none"}`);
    } else {
      if (result.rebaselined)
        console.log(
          `Replaced draft migration records with: ${result.rebaselined.join(", ")}`,
        );
      for (const tag of result.recognized)
        console.log(`Recorded existing migration: ${tag}`);
      for (const name of result.named)
        console.log(`Recorded migration filename: ${name}`);
      for (const tag of result.pending) console.log(`Applied: ${tag}`);
      console.log(
        result.pending.length
          ? "PostgreSQL migrations committed"
          : "Database is up to date",
      );
    }
  } catch (error) {
    // Do not print connection configuration, credentials or stack traces.
    console.error(`Migration failed: ${error.message}`);
    process.exitCode = 1;
  }
}
