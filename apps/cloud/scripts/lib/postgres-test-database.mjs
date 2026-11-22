import { randomUUID } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import pg from "pg";
import { migrationsDirectory } from "./postgres-migrations.mjs";

export async function createTestDatabase() {
  const adminUrl =
    process.env.TEST_POSTGRES_ADMIN_URL ??
    "postgres://liaoran:liaoran@host.docker.internal:5432/liaoran_test";
  const name = `liaoran_test_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  try {
    await admin.connect();
    await admin.query(`CREATE DATABASE "${name}"`);
  } catch (error) {
    await admin.end();
    throw error;
  }
  return {
    connectionString: url.toString(),
    async drop() {
      try {
        await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
      } finally {
        await admin.end();
      }
    },
  };
}

export async function temporaryMigrations(run, { before } = {}) {
  const path = await mkdtemp(join(tmpdir(), "liaoran-migrations-"));
  try {
    await cp(fileURLToPath(migrationsDirectory), path, { recursive: true });
    const directory = pathToFileURL(`${path}/`);
    if (before) {
      const journalFile = new URL("meta/_journal.json", directory);
      const journal = JSON.parse(await readFile(journalFile, "utf8"));
      const kept = journal.entries.findIndex((entry) => entry.tag === before);
      for (const entry of journal.entries.slice(kept)) await rm(new URL(`${entry.tag}.sql`, directory));
      await writeFile(journalFile, JSON.stringify({ ...journal, entries: journal.entries.slice(0, kept) }));
    }
    await run(directory);
  } finally {
    await rm(path, { recursive: true, force: true });
  }
}
