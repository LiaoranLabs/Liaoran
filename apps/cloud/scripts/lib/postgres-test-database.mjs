import { randomUUID } from "node:crypto";
import pg from "pg";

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
