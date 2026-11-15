import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);

function load(path, dependencies = {}) {
  const output = ts.transpileModule(
    readFileSync(new URL(path, import.meta.url), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;
  const module = { exports: {} };
  new Function("exports", "module", "require", output)(
    module.exports,
    module,
    (name) => (name in dependencies ? dependencies[name] : require(name)),
  );
  return module.exports;
}

function fixture() {
  let authenticated = 0;
  const origins = load("../../src/lib/origin.ts");
  const cors = load("../../src/lib/cors.ts", { "./origin": origins });
  const { organizationsRouter } = load("../../src/routes/organizations.ts", {
    "@liaoran/shared/locales": {
      getPreferredLocale: () => "en",
      LOCALE_HEADER: "X-Liaoran-Locale",
    },
    "../lib/broadcast": { broadcastToUser: async () => undefined },
    "../lib/cors": cors,
    "../lib/with-auth": {
      withAuthedUser: async (context, run) => {
        authenticated++;
        return run({ id: "owner", name: "Owner", email: "owner@example.test" });
      },
    },
    "../services/organization": {
      createOrganization: async (_, __, name) => ({
        id: "org_test",
        kind: "organization",
        name,
        role: "owner",
      }),
    },
  });
  return {
    authenticated: () => authenticated,
    request: (path, init) =>
      organizationsRouter.fetch(
        new Request(`https://liaoran.test${path}`, init),
        { BETTER_AUTH_URL: "https://liaoran.test" },
      ),
  };
}

test("organization mutations reject an untrusted origin before authentication", async () => {
  const app = fixture();
  for (const [path, method] of [
    ["/organizations", "POST"],
    ["/organizations/org_test", "PATCH"],
    ["/organizations/org_test", "DELETE"],
    ["/organizations/org_test/invitations", "POST"],
    ["/organizations/org_test/invitations/invite", "DELETE"],
    ["/organizations/org_test/members/member", "PATCH"],
    ["/organizations/org_test/members/member", "DELETE"],
    ["/organizations/org_test/leave", "POST"],
    ["/organization-invitations/invite/accept", "POST"],
  ]) {
    for (const contentType of ["application/json", "text/plain"]) {
      const response = await app.request(path, {
        method,
        headers: {
          origin: "https://untrusted.liaoran.test",
          "content-type": contentType,
        },
        body: JSON.stringify({ name: "Unwanted team" }),
      });
      assert.equal(response.status, 403, `${method} ${path} ${contentType}`);
    }
  }
  assert.equal(app.authenticated(), 0);
});

test("organization creation accepts trusted browser and native requests", async () => {
  const app = fixture();
  for (const origin of [
    "https://liaoran.test",
    "https://m.liaoran.com",
    undefined,
  ]) {
    const response = await app.request("/organizations", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(origin ? { origin } : {}),
      },
      body: JSON.stringify({ name: "Team" }),
    });
    assert.equal(response.status, 201);
    assert.equal((await response.json()).organization.name, "Team");
  }
  assert.equal(app.authenticated(), 3);
});

test("organization creation rejects oversized request bodies", async () => {
  const app = fixture();
  const response = await app.request("/organizations", {
    method: "POST",
    headers: {
      origin: "https://liaoran.test",
      "content-type": "application/json",
    },
    body: JSON.stringify({ name: "x".repeat(8 * 1024) }),
  });
  assert.equal(response.status, 413);
});
