import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { Hono } from "hono";
import ts from "typescript";

const require = createRequire(import.meta.url);
function load(path, dependencies = {}) {
  const output = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  new Function("exports", "module", "require", output)(module.exports, module, (name) => name in dependencies ? dependencies[name] : require(name));
  return module.exports;
}

const { corsMiddleware } = load("../../src/lib/cors.ts", {
  "./origin": load("../../src/lib/origin.ts"),
});

function fixture() {
  const app = new Hono();
  let authenticated = 0;
  app.use("*", corsMiddleware);
  app.get("/api/data", (c) => {
    authenticated++;
    return c.json({ error: "auth required" }, 401);
  });
  return { app, authenticated: () => authenticated };
}

test("cross-origin clients retain account, Team, upload and conditional download headers", async () => {
  const { app, authenticated } = fixture();
  const requiredHeaders = [
    "authorization", "content-type", "x-liaoran-space", "x-liaoran-locale", "x-liaoran-timezone",
    "accept", "accept-language", "range", "if-range", "if-none-match", "if-modified-since",
  ];
  const response = await app.request("https://liaoran.test/api/data", {
    method: "OPTIONS",
    headers: {
      Origin: "https://m.liaoran.com",
      "Access-Control-Request-Method": "PUT",
      "Access-Control-Request-Headers": requiredHeaders.join(","),
    },
  }, {});
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "https://m.liaoran.com");
  assert.equal(response.headers.get("Access-Control-Allow-Credentials"), "true");
  const allowed = response.headers.get("Access-Control-Allow-Headers").toLowerCase().split(",");
  for (const header of requiredHeaders) assert.ok(allowed.includes(header), header);
  assert.equal(authenticated(), 0);
});

test("preflight never reads or parses attacker-controlled requested headers and never reflects unknown headers", async () => {
  const { app, authenticated } = fixture();
  const request = new Request("https://liaoran.test/api/data", {
    method: "OPTIONS",
    headers: {
      Origin: "https://m.liaoran.com",
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": `x-privileged-command${" ".repeat(32 * 1024)}x-unknown`,
    },
  });
  let reads = 0;
  const get = request.headers.get.bind(request.headers);
  request.headers.get = (name) => {
    if (name.toLowerCase() === "access-control-request-headers") {
      reads++;
      throw new Error("Attacker-controlled CORS headers must not be parsed");
    }
    return get(name);
  };
  const response = await app.fetch(request, {});
  assert.equal(response.status, 204);
  assert.equal(reads, 0);
  assert.equal(authenticated(), 0);
  const allowed = response.headers.get("Access-Control-Allow-Headers").toLowerCase();
  assert.equal(allowed.includes("x-privileged-command"), false);
  assert.equal(allowed.includes("x-unknown"), false);
});

test("CORS preserves origin restrictions and does not authorize application requests", async () => {
  const { app, authenticated } = fixture();
  const denied = await app.request("https://liaoran.test/api/data", {
    method: "OPTIONS",
    headers: { Origin: "https://untrusted.example", "Access-Control-Request-Method": "GET" },
  }, {});
  assert.equal(denied.headers.get("Access-Control-Allow-Origin"), null);
  assert.equal(authenticated(), 0);
  const response = await app.request("https://liaoran.test/api/data", {
    headers: { Origin: "https://m.liaoran.com", "X-Privileged-Command": "bypass" },
  }, {});
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "https://m.liaoran.com");
  assert.equal(authenticated(), 1);
});
