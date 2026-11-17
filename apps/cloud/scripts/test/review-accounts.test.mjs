import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { emailOTP } from "better-auth/plugins";
import ts from "typescript";

const require = createRequire(import.meta.url);
function load(path, dependencies = {}) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const module = { exports: {} };
  new Function("exports", "module", "require", outputText)(module.exports, module,
    (name) => name in dependencies ? dependencies[name] : require(name));
  return module.exports;
}

const review = load("../../src/lib/review-accounts.ts");
const credentials = {
  "reviewer-3@example.test": "573192",
  "reviewer-1@example.test": "824619",
};
const env = { APP_REVIEW_LOGIN_CODES_JSON: JSON.stringify(credentials) };

test("review credentials are restricted to two exact non-administrative accounts", () => {
  for (const [email, code] of Object.entries(credentials)) {
    assert.equal(review.reviewLoginCode(env, { email, type: "sign-in" }), code);
    assert.equal(review.reviewLoginCode(env, { email: ` ${email.toUpperCase()} `, type: "sign-in" }), code);
    assert.equal(review.reviewLoginCode({ ...env, BACKOFFICE_ADMIN_EMAILS: email }, { email, type: "sign-in" }), undefined);
  }
  for (const email of ["person@liaoran.com", "reviewer-2@example.test", "reviewer-4@example.test"]) {
    assert.equal(review.reviewLoginCode(env, { email, type: "sign-in" }), undefined);
  }
});

test("review codes cannot verify email changes, reset passwords or replace the development OTP", () => {
  for (const type of ["email-verification", "forget-password", "change-email", "", undefined]) {
    assert.equal(review.reviewLoginCode(env, { email: "reviewer-3@example.test", type }), undefined);
  }
  assert.equal(review.reviewLoginCode({ ...env, IS_DEV: "1" }, { email: "reviewer-3@example.test", type: "sign-in" }), undefined);
});

test("missing or malformed secrets never enable reusable review login", () => {
  for (const raw of [undefined, "", "invalid-json", "null", "[]", "123", "{}", JSON.stringify({ "reviewer-3@example.test": "000000" }), JSON.stringify({ "reviewer-3@example.test": 573192 }), JSON.stringify({ "reviewer-3@example.test": "57319" }), JSON.stringify({ "reviewer-3@example.test": "573192", "person@liaoran.com": "824619" })]) {
    assert.equal(review.reviewLoginCode({ APP_REVIEW_LOGIN_CODES_JSON: raw }, { email: "reviewer-3@example.test", type: "sign-in" }), undefined);
  }
});

function fixture(overrides = {}) {
  const sent = [];
  const logs = [];
  const { createEmailOtpOptions } = load("../../src/lib/auth-email-otp.ts", {
    "@liaoran/shared/locales": { getPreferredLocale: () => "en" },
    "./agent-language": { RESPONSE_LANGUAGE_HEADER: "x-liaoran-response-language" },
    "./auth-emails": { verificationOtpEmail: (otp) => ({ subject: "Code", html: otp }) },
    "./email": {
      isEmailConfigured: () => true,
      sendEmail: async (_env, message) => { sent.push(message); return true; },
    },
    "./log": { log: { info: (...args) => logs.push(args) } },
    "./review-accounts": review,
  });
  const options = createEmailOtpOptions({ ...env, ...overrides });
  const database = { user: [], session: [], account: [], verification: [] };
  const auth = betterAuth({
    baseURL: "https://auth.test",
    secret: "review-test-only-auth-secret-at-least-32-characters",
    database: memoryAdapter(database),
    plugins: [emailOTP(options)],
    logger: { disabled: true },
    rateLimit: { enabled: false },
  });
  const request = (path, body) => auth.handler(new Request(`https://auth.test/api/auth${path}`, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "https://auth.test" }, body: JSON.stringify(body),
  }));
  const send = (email) => request("/email-otp/send-verification-otp", { email, type: "sign-in" });
  const signIn = (email, otp) => request("/sign-in/email-otp", { email, otp });
  return { sent, logs, options, database, send, signIn };
}

test("both review accounts can repeat sign-in without mailbox delivery", async () => {
  const f = fixture();
  for (const [email, code] of Object.entries(credentials)) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      assert.equal((await f.send(email)).status, 200);
      const response = await f.signIn(email, code);
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.equal(result.user.email, email);
      assert.ok(result.token);
      assert.equal((await f.signIn(email, code)).status, 400);
    }
  }
  assert.equal(f.sent.length, 0);
  assert.equal(f.logs.length, 0);
  assert.equal(f.database.user.length, 2);
});

test("wrong codes and expired challenges cannot authenticate a review account", async () => {
  const f = fixture();
  const email = "reviewer-3@example.test";
  assert.equal((await f.signIn(email, credentials[email])).status, 400);
  await f.send(email);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    assert.equal((await f.signIn(email, "999999")).status, 400);
  }
  assert.equal((await f.signIn(email, credentials[email])).status, 403);
  await f.send(email);
  for (const record of f.database.verification) record.expiresAt = new Date(Date.now() - 1000);
  assert.equal((await f.signIn(email, credentials[email])).status, 400);
  assert.equal(f.database.user.length, 0);
});

test("ordinary users retain random emailed OTPs and cannot use review credentials", async () => {
  const f = fixture();
  const email = "ordinary@example.com";
  assert.equal(f.options.generateOTP({ email, type: "sign-in" }), undefined);
  assert.equal((await f.send(email)).status, 200);
  assert.equal(f.sent.length, 1);
  const otp = f.sent[0].html;
  assert.match(otp, /^\d{6}$/);
  for (const code of Object.values(credentials)) {
    assert.equal((await f.signIn(email, code)).status, 400);
  }
  assert.equal((await f.signIn(email, otp)).status, 200);
});

test("development continues using its development-only code", () => {
  const f = fixture({ IS_DEV: "1" });
  assert.equal(f.options.generateOTP({ email: "reviewer-3@example.test", type: "sign-in" }), "000000");
  assert.equal(f.options.generateOTP({ email: "ordinary@example.com", type: "sign-in" }), "000000");
  assert.equal(f.options.expiresIn, 600);
  assert.equal(f.options.allowedAttempts, 3);
});
