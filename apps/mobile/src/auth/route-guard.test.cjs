const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const { dirname, resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const mobileRoot = resolve(__dirname, "../..");

// Transpile-and-run a TS module, resolving its relative imports the
// same way (bare imports fall back to node's require).
function loadTsModule(sourcePath) {
  const source = readFileSync(sourcePath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  const sandboxRequire = (id) =>
    id.startsWith(".")
      ? loadTsModule(resolve(dirname(sourcePath), `${id}.ts`))
      : require(id);
  vm.runInNewContext(
    outputText,
    { module: mod, exports: mod.exports, require: sandboxRequire },
    { filename: sourcePath },
  );
  return mod.exports;
}

function loadRouteGuard() {
  const sourcePath = resolve(mobileRoot, "src/auth/route-guard.ts");
  assert.ok(
    existsSync(sourcePath),
    "src/auth/route-guard.ts should define mobile auth route decisions",
  );
  return loadTsModule(sourcePath);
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

test("root gate is not an auth-only public route", () => {
  const { isAuthOnlyPublicRoute } = loadRouteGuard();

  assert.equal(isAuthOnlyPublicRoute([]), false);
  assert.equal(isAuthOnlyPublicRoute(["(tabs)", "inbox"]), false);
  assert.equal(isAuthOnlyPublicRoute(["(auth)", "login"]), true);
  assert.equal(isAuthOnlyPublicRoute(["auth", "callback"]), true);
});

test("post-login destination is the inbox tab", () => {
  const { POST_LOGIN_ROUTE } = loadRouteGuard();
  assert.equal(POST_LOGIN_ROUTE, "/(tabs)/inbox");
});

test("mobile web root routes signed-in users to inbox and signed-out users to apex", () => {
  const { decideRootAuthDestination, POST_LOGIN_ROUTE } = loadRouteGuard();

  const signedIn = decideRootAuthDestination({
    accessToken: "token",
    platform: "web",
  });
  const signedOut = decideRootAuthDestination({
    accessToken: null,
    platform: "web",
  });

  assert.equal(signedIn.type, "internal");
  assert.equal(signedIn.href, POST_LOGIN_ROUTE);
  assert.equal(signedOut.type, "external");
  assert.equal(signedOut.href, "https://liaoran.com/login");
});

test("explicit sign-out lands on apex home on web and app login natively", () => {
  const { getPostSignOutDestination } = loadRouteGuard();

  const signOutWeb = getPostSignOutDestination("web");
  assert.equal(signOutWeb.type, "external");
  assert.equal(signOutWeb.href, "https://liaoran.com/");
  const signOutNative = getPostSignOutDestination("ios");
  assert.equal(signOutNative.type, "internal");
  assert.equal(signOutNative.href, "/(auth)/login");
});

test("native root still sends signed-out users to app login", () => {
  const { decideRootAuthDestination } = loadRouteGuard();

  const destination = decideRootAuthDestination({
    accessToken: null,
    platform: "ios",
  });

  assert.equal(destination.type, "internal");
  assert.equal(destination.href, "/(auth)/login");
});
