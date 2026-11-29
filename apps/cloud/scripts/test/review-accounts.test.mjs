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
const appleReviewer = "apple-reviewer@example.test";
const playReviewer = "play-reviewer@example.test";
const credentials = {
  [appleReviewer]: "123456",
  [playReviewer]: "654321",
};
const env = { APP_REVIEW_LOGIN_CODES_JSON: JSON.stringify(credentials) };

test("only configured non-administrator reviewer accounts receive review codes", () => {
  for (const [email, code] of Object.entries(credentials)) {
    const paddedEmail = ` ${email.toUpperCase()} `;
    const adminEnv = { ...env, BACKOFFICE_ADMIN_EMAILS: email.toUpperCase() };

    assert.equal(review.reviewLoginCode(env, { email, type: "sign-in" }), code);
    assert.equal(review.reviewLoginCode(env, { email: paddedEmail, type: "sign-in" }), code);
    assert.equal(review.reviewLoginCode(adminEnv, { email, type: "sign-in" }), undefined);
  }
  assert.equal(
    review.reviewLoginCode(env, { email: "unconfigured-reviewer@example.test", type: "sign-in" }),
    undefined,
  );
});

test("review codes cannot verify email changes, reset passwords or replace the development OTP", () => {
  for (const type of ["email-verification", "forget-password", "change-email", "", undefined]) {
    assert.equal(review.reviewLoginCode(env, { email: appleReviewer, type }), undefined);
  }
  assert.equal(
    review.reviewLoginCode({ ...env, IS_DEV: "1" }, { email: appleReviewer, type: "sign-in" }),
    undefined,
  );
});

test("missing or malformed secrets never enable reusable review login", () => {
  const malformed = [
    undefined,
    "",
    "invalid-json",
    "null",
    "[]",
    "123",
    "{}",
    JSON.stringify({ [appleReviewer]: "000000" }),
    JSON.stringify({ [appleReviewer]: 123456 }),
    JSON.stringify({ [appleReviewer]: "12345" }),
    JSON.stringify({ ...credentials, invalid: "123456" }),
    JSON.stringify({ ...credentials, "UPPERCASE@example.test": "123456" }),
  ];
  for (const raw of malformed) {
    assert.equal(
      review.reviewLoginCode({ APP_REVIEW_LOGIN_CODES_JSON: raw }, { email: appleReviewer, type: "sign-in" }),
      undefined,
    );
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

test("configured reviewers can repeat sign-in without mailbox delivery", async () => {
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
  const email = appleReviewer;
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
  for (const code of Object.values(credentials).filter((code) => code !== otp)) {
    assert.equal((await f.signIn(email, code)).status, 400);
  }
  assert.equal((await f.signIn(email, otp)).status, 200);
});

test("development continues using its development-only code", () => {
  const f = fixture({ IS_DEV: "1" });
  assert.equal(f.options.generateOTP({ email: appleReviewer, type: "sign-in" }), "000000");
  assert.equal(f.options.generateOTP({ email: "ordinary@example.com", type: "sign-in" }), "000000");
  assert.equal(f.options.expiresIn, 600);
  assert.equal(f.options.allowedAttempts, 3);
});
