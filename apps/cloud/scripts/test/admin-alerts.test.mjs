import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createTestSourceLoader } from "../lib/test-source-loader.mjs";

const load = createTestSourceLoader(fileURLToPath(new URL("../../..", import.meta.url)));
const { alertsRouter } = load("cloud/src/routes/alerts.ts", {
  "drizzle-orm": {},
  "../db": {},
  "../db/schema/global": {},
  "../lib/auth": {},
  "../lib/log": { log: { warn() {}, critical() {} } },
});

function fixture(overrides = {}) {
  const sent = [];
  const env = {
    ALERT_WEBHOOK_SECRET: "alert-secret",
    BACKOFFICE_ADMIN_EMAILS: " Ops@Example.test , second@example.test ",
    EMAIL_FROM: "Liaoran <noreply@example.test>",
    SEND_EMAIL: { send: async (message) => sent.push(message) },
    ...overrides,
  };
  const post = (body, secret = "alert-secret") =>
    alertsRouter.request(
      "/cloudflare",
      {
        method: "POST",
        headers: secret === null ? {} : { "cf-webhook-auth": secret },
        body: typeof body === "string" ? body : JSON.stringify(body),
      },
      env,
    );
  return { post, sent };
}

test("alert webhook rejects callers without the configured secret", async () => {
  for (const [secret, overrides] of [
    [null, {}],
    ["wrong-secret", {}],
    ["alert-secret-longer", {}],
    ["", { ALERT_WEBHOOK_SECRET: "" }],
    ["anything", { ALERT_WEBHOOK_SECRET: undefined }],
  ]) {
    const { post, sent } = fixture(overrides);
    const response = await post({ text: "ignored" }, secret);
    assert.equal(response.status, 401);
    assert.deepEqual(sent, []);
  }
});

test("alert webhook emails every admin and escapes the alert", async () => {
  const { post, sent } = fixture();
  const alert = {
    name: "Email admins",
    text: "AggregateError: Scheduled maintenance failed: model-health\n<b>second line</b>",
    data: { issue: "<script>" },
  };
  const response = await post(alert);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { received: true, sent: 2 });
  assert.deepEqual(sent.map((message) => message.to).sort(), ["ops@example.test", "second@example.test"]);
  for (const message of sent) {
    assert.deepEqual(message.from, { name: "Liaoran", email: "noreply@example.test" });
    assert.equal(message.subject, "[Liaoran alert] AggregateError: Scheduled maintenance failed: model-health");
    assert.ok(message.html.includes("&lt;b&gt;second line&lt;/b&gt;"));
    assert.ok(message.html.includes("&lt;script&gt;"));
    assert.ok(!message.html.includes("<script>"));
  }
});

test("alert webhook accepts Cloudflare's test message and falls back to the alert name", async () => {
  const { post, sent } = fixture();
  assert.equal((await post({ text: "Hello World! This is a test message." })).status, 200);
  assert.equal((await post({ name: "Email admins", alert_type: "workers_issue" })).status, 200);
  assert.equal((await post({})).status, 200);
  assert.deepEqual(
    sent.filter((message) => message.to === "ops@example.test").map((message) => message.subject),
    ["[Liaoran alert] Hello World! This is a test message.", "[Liaoran alert] Email admins", "[Liaoran alert] Cloudflare alert"],
  );
});

test("alert webhook refuses payloads that are not a JSON object", async () => {
  const { post, sent } = fixture();
  for (const body of ["not json", "[1]", "null", "\"text\""])
    assert.equal((await post(body)).status, 400);
  assert.deepEqual(sent, []);
});

test("alert webhook fails when no admin could be emailed", async () => {
  for (const overrides of [
    { BACKOFFICE_ADMIN_EMAILS: "" },
    { SEND_EMAIL: undefined },
    { SEND_EMAIL: { send: async () => { throw new Error("mail down"); } } },
  ]) {
    const { post } = fixture(overrides);
    const response = await post({ text: "model offline" });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "No admin received the alert" });
  }
});
