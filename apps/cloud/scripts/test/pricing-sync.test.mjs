import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { after, before, test } from "node:test";
import pg from "pg";
import { createTestDatabase } from "../lib/postgres-test-database.mjs";
import { migratePostgres } from "../lib/postgres-migrations.mjs";

const exec = promisify(execFile);
const root = fileURLToPath(new URL("../../", import.meta.url));
let database;
let directory;
let preload;

before(async () => {
  database = await createTestDatabase();
  await migratePostgres({ connectionString: database.connectionString });
  directory = await mkdtemp(join(tmpdir(), "liaoran-price-sync-"));
  preload = join(directory, "source.mjs");
  const fixtureRoot = new URL("../../test/fixtures/sandbox-pricing/", import.meta.url).href;
  await writeFile(preload, `import { readFile } from 'node:fs/promises';
const fixtureRoot = ${JSON.stringify(fixtureRoot)};
globalThis.fetch = async (url) => {
  if (String(url).endsWith('/docs/containers/platform/pricing.mdx'))
    return new Response(await readFile(new URL('containers.mdx', fixtureRoot), 'utf8'));
  if (String(url).endsWith('/partials/durable-objects/durable-objects-pricing.mdx'))
    return new Response(await readFile(new URL('durable-objects.mdx', fixtureRoot), 'utf8'));
  throw new Error('Model price source is offline');
};
`);
});
after(async () => {
  await database?.drop();
  if (directory) await rm(directory, { recursive: true, force: true });
});

function sync(provider) {
  return exec(process.execPath, ["--import", preload, "scripts/sync-ai-pricing.ts"], {
    cwd: root,
    env: { ...process.env, DATABASE_URL: database.connectionString, AI_PROVIDER: provider ? JSON.stringify(provider) : "" },
    timeout: 30_000,
  });
}

async function prices() {
  const client = new pg.Client({ connectionString: database.connectionString });
  try {
    await client.connect();
    return (await client.query("SELECT id,provider,model,pricing,fetched_at FROM ai_models ORDER BY created_at,id")).rows;
  } finally { await client.end(); }
}

test("OpenRouter-only configuration initializes Sandbox prices and repeated runs keep one version", async () => {
  const provider = { low: { provider: "openrouter", model: "test/model", apiKey: "test" } };
  const first = await sync(provider);
  assert.match(first.stdout, /Sandbox prices only/);
  const [row] = await prices();
  assert.equal(row.provider, "cloudflare");
  assert.equal(row.model, "sandbox/standard-2");
  assert.deepEqual(row.pricing, {
    kind: "sandbox",
    rates: { cpu: 0.00002, memory: 0.0000025, disk: 0.00000007, durableObject: 0.0000125 },
  });
  await sync(provider);
  const repeated = await prices();
  assert.equal(repeated.length, 1);
  assert.equal(repeated[0].id, row.id);
  assert.ok(repeated[0].fetched_at >= row.fetched_at);
});

test("Sandbox refresh works without any configured AI model", async () => {
  const result = await sync();
  assert.match(result.stdout, /Sandbox prices only/);
  assert.equal((await prices()).length, 1);
});

test("custom models are excluded from automatic price synchronization", async () => {
  const result = await sync({ low: {
    provider: "custom", model: "configured-model", apiKey: "test",
    baseUrl: "https://provider.example/v1",
  } });
  assert.match(result.stdout, /Sandbox prices only/);
  assert.deepEqual((await prices()).map((row) => row.model), ["sandbox/standard-2"]);
});

test("a failed model source still permits Sandbox refresh and reports a failure", async () => {
  const [before] = await prices();
  await assert.rejects(sync({
    low: { provider: "openrouter", model: "test/model", apiKey: "test" },
    high: {
      provider: "cloudflare", model: "@cf/test", apiKey: "test",
      baseUrl: "https://api.cloudflare.com/client/v4/accounts/test-account/ai",
    },
  }), (error) => {
    assert.match(error.stderr, /Model price source is offline/);
    assert.match(error.stdout, /cloudflare\/sandbox\/standard-2/);
    return error.code === 1;
  });
  const [after] = await prices();
  assert.equal(after.id, before.id);
  assert.ok(after.fetched_at > before.fetched_at);
});
