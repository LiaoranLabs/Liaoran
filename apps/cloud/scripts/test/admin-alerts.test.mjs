import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createTestSourceLoader } from "../lib/test-source-loader.mjs";

const load = createTestSourceLoader(fileURLToPath(new URL("../../..", import.meta.url)));
const { emailAdmins } = load("cloud/src/lib/admin-alerts.ts", {
  "drizzle-orm": {},
  "../db": {},
  "../db/schema/global": {},
  "./auth": {},
  "./log": { log: { warn() {}, critical() {} } },
});

function fixture(overrides = {}) {
  const sent = [];
  return {
    sent,
    env: {
      BACKOFFICE_ADMIN_EMAILS: " Ops@Example.test , second@example.test ",
      EMAIL_FROM: "Liaoran <noreply@example.test>",
      SEND_EMAIL: { send: async (message) => sent.push(message) },
      ...overrides,
    },
  };
}

test("admin alerts reach every backoffice admin with escaped details", async () => {
  const { env, sent } = fixture();
  await emailAdmins(env, "Scheduled maintenance failed: model-health", [
    "model-health: Configured AI models failed a health check\ncloudflare @cf/example/model: <b>Not Found</b>",
    "This email repeats every hour until the run succeeds.",
  ]);
  assert.deepEqual(sent.map((message) => message.to).sort(), ["ops@example.test", "second@example.test"]);
  for (const message of sent) {
    assert.deepEqual(message.from, { name: "Liaoran", email: "noreply@example.test" });
    assert.equal(message.subject, "[Liaoran alert] Scheduled maintenance failed: model-health");
    assert.equal(
      message.html,
      '<html lang="en"><body><p style="white-space:pre-wrap">model-health: Configured AI models failed a health check\ncloudflare @cf/example/model: &lt;b&gt;Not Found&lt;/b&gt;</p><p style="white-space:pre-wrap">This email repeats every hour until the run succeeds.</p></body></html>',
    );
  }
});

test("admin alerts do nothing without admins and survive a mail failure", async () => {
  const none = fixture({ BACKOFFICE_ADMIN_EMAILS: "" });
  await emailAdmins(none.env, "subject", ["detail"]);
  assert.deepEqual(none.sent, []);

  const unconfigured = fixture({ SEND_EMAIL: undefined });
  await emailAdmins(unconfigured.env, "subject", ["detail"]);

  const failing = fixture({ SEND_EMAIL: { send: async () => { throw new Error("mail down"); } } });
  await emailAdmins(failing.env, "subject", ["detail"]);
});
