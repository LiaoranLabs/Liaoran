import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { URL } from "node:url";
import { Client } from "pg";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  interface ProvidedContext {
    testPostgresUrl: string;
    testPostgresDatabase: string;
  }
}

export default async function setup(project: TestProject) {
  // Never fall back to DATABASE_URL or Wrangler's development connection.
  const adminUrl =
    process.env.TEST_POSTGRES_ADMIN_URL ??
    "postgres://liaoran:liaoran@host.docker.internal:5432/liaoran_test";
  if (!adminUrl) {
    throw new Error(
      "Set TEST_POSTGRES_ADMIN_URL to a dedicated PostgreSQL test server. " +
        "The account must be able to create databases and the liaoran_app role.",
    );
  }
  const database = `liaoran_test_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(adminUrl);
  url.pathname = `/${database}`;
  const admin = new Client({ connectionString: adminUrl });
  const client = new Client({ connectionString: url.toString() });
  let created = false;
  const dropDatabase = async () => {
    if (!created) return;
    const cleanup = new Client({ connectionString: adminUrl });
    try {
      await cleanup.connect();
      // Only drop the exact random database created by this setup.
      await cleanup.query(`DROP DATABASE "${database}" WITH (FORCE)`);
      created = false;
    } finally {
      await cleanup.end();
    }
  };
  try {
    try {
      await admin.connect();
      await admin.query(`CREATE DATABASE "${database}"`);
      created = true;
      await client.connect();
      const directory = new URL("../migrations/postgres/", import.meta.url);
      for (const name of (await readdir(directory))
        .filter((name) => name.endsWith(".sql"))
        .sort()) {
        await client.query(await readFile(new URL(name, directory), "utf8"));
      }
      project.provide("testPostgresUrl", url.toString());
      project.provide("testPostgresDatabase", database);
    } finally {
      await client.end();
      await admin.end();
    }
  } catch (error) {
    await dropDatabase();
    throw error;
  }
  return dropDatabase;
}
