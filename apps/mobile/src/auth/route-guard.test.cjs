const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

function loadRouteGuard() {
  const sourcePath = resolve(mobileRoot, "src/auth/route-guard.ts");
  assert.ok(
    existsSync(sourcePath),
    "src/auth/route-guard.ts should define mobile auth route decisions",
  );
  const source = readFileSync(sourcePath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  const sandbox = {
    module: mod,
    exports: mod.exports,
    require,
  };

  vm.runInNewContext(outputText, sandbox, { filename: "route-guard.ts" });
  return mod.exports;
}

test("private direct routes redirect to login after a signed-out check", () => {
  const { decideAuthRoute, getAuthRouteKey } = loadRouteGuard();
  const segments = ["(tabs)", "today"];
  const routeKey = getAuthRouteKey(segments);

  assert.equal(
    decideAuthRoute({
      segments,
      status: "signed-out",
      checkedRouteKey: routeKey,
    }),
    "redirect-login",
  );
});

test("private direct routes wait while auth is unresolved", () => {
  const { decideAuthRoute, getAuthRouteKey } = loadRouteGuard();
  const segments = ["tasks", "[id]"];

  assert.equal(
    decideAuthRoute({
      segments,
      status: "checking",
      checkedRouteKey: getAuthRouteKey(segments),
    }),
    "loading",
  );
});

test("stale auth checks do not redirect a newly visited private route", () => {
  const { decideAuthRoute } = loadRouteGuard();

  assert.equal(
    decideAuthRoute({
      segments: ["capture"],
      status: "signed-out",
      checkedRouteKey: "(tabs)/today",
    }),
    "loading",
  );
});

test("a signed-in tab switch stays allowed without re-showing loading", () => {
  const { decideAuthRoute, getAuthRouteKey } = loadRouteGuard();

  // Switched from one tab to another: the route key no longer matches the
  // one we last checked, but the access token is global so we must not flash
  // the loading overlay (the cause of the tab-switch flicker).
  assert.equal(
    decideAuthRoute({
      segments: ["(tabs)", "inbox"],
      status: "signed-in",
      checkedRouteKey: getAuthRouteKey(["(tabs)", "today"]),
    }),
    "allow",
  );
});

test("login and OAuth callback routes stay public", () => {
  const { decideAuthRoute } = loadRouteGuard();

  assert.equal(
    decideAuthRoute({
      segments: ["(auth)", "login"],
      status: "signed-out",
      checkedRouteKey: "(auth)/login",
    }),
    "allow",
  );
  assert.equal(
    decideAuthRoute({
      segments: ["auth", "callback"],
      status: "signed-out",
      checkedRouteKey: "auth/callback",
    }),
    "allow",
  );
});

test("root layout wires the mobile auth route gate", () => {
  const source = readFileSync(resolve(mobileRoot, "app/_layout.tsx"), "utf8");
  const gateIndex = source.indexOf("<AuthRouteGate");
  const stackIndex = source.indexOf("<Stack");

  assert.match(source, /function AuthRouteGate/);
  assert.match(source, /useSegments\(\)/);
  assert.match(source, /decideAuthRoute/);
  assert.match(source, /router\.replace\("\/\(auth\)\/login"\)/);
  assert.match(source, /publicRoute\) return;\n\s+setAuth\(\(current\) =>/);
  assert.doesNotMatch(source, /<Redirect/);
  assert.ok(gateIndex !== -1, "root layout should mount AuthRouteGate");
  assert.ok(stackIndex !== -1, "root layout should mount Stack");
  assert.ok(
    gateIndex < stackIndex,
    "auth route gate should run beside the Stack, not wrap/unmount it",
  );
});
