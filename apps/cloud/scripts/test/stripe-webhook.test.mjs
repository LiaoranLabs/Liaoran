import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createTestSourceLoader } from "../lib/test-source-loader.mjs";

const load = createTestSourceLoader(fileURLToPath(new URL("../../..", import.meta.url)));
const { constructStripeWebhookEvent } = load("cloud/src/lib/billing/stripe-webhook.ts", {
  "../log": {},
  "./credits": {},
  "./stripe-client": {},
  "./stripe-subscriptions": {},
});
const secret = "whsec_fixture";
const now = new Date("2026-11-21T00:00:00.000Z");
const seconds = now.getTime() / 1000;
const sign = (payload, key = secret, timestamp = seconds) =>
  `t=${timestamp},v1=${createHmac("sha256", key).update(`${timestamp}.${payload}`).digest("hex")}`;
const construct = (payload, signatureHeader = sign(payload)) =>
  constructStripeWebhookEvent({ payload, signatureHeader, secret, now });

test("Stripe webhooks accept only fresh snapshot events signed with the endpoint secret", async () => {
  const snapshot = JSON.stringify({
    id: "evt_fixture",
    type: "checkout.session.completed",
    data: { object: { id: "cs_fixture", mode: "subscription" } },
  });
  assert.deepEqual(await construct(snapshot), JSON.parse(snapshot));
  assert.deepEqual(await construct(snapshot, sign(snapshot, secret, seconds - 300)), JSON.parse(snapshot));

  await assert.rejects(construct(snapshot, null), /signature header is missing/);
  await assert.rejects(construct(snapshot, "v1=00"), /signature header is invalid/);
  await assert.rejects(construct(snapshot, sign(snapshot, "whsec_other")), /signature verification failed/);
  await assert.rejects(construct(snapshot, sign(`${snapshot} `)), /signature verification failed/);
  await assert.rejects(construct(snapshot, sign(snapshot, secret, seconds - 301)), /outside tolerance/);

  const thin = JSON.stringify({
    id: "evt_test_fixture",
    object: "v2.core.event",
    type: "v1.checkout.session.completed",
    related_object: { id: "cs_fixture", type: "checkout.session", url: "/v1/checkout/sessions/cs_fixture" },
  });
  await assert.rejects(construct(thin), /not a snapshot event/);
});
